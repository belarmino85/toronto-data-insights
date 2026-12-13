import "server-only";

import {
  DuckDBConnection,
  DuckDBInstance,
  StatementType,
  type DuckDBValue,
  type Json,
} from "@duckdb/node-api";

import os from "node:os";
import path from "node:path";

import { resolveDbSource } from "./source.ts";
import { LeaseCounter } from "./lease.ts";
import { ensureStudyFiles, localFile, presentStudyFiles, STUDY_DIR } from "./study.ts";
import {
  eventsSelect,
  exposedColumns,
  pickDimensions,
  qualityIssues,
  qualitySql,
  quote,
  signalsSelect,
  viewSql,
  type ColumnStats,
  type QualityCounts,
  type StudyEntry,
  type StudyQuality,
} from "./study_sql.ts";

/**
 * Conexão DuckDB travada (PRD seção 11). O banco impõe os limites, não o prompt:
 * - arquivo aberto em modo somente leitura;
 * - acesso externo (arquivos, URLs, ATTACH, INSTALL) desligado e configuração travada;
 * - uma única instrução SELECT por chamada;
 * - tempo máximo por consulta (interrupção) e limite de linhas no resultado.
 */

export const LIMITS = {
  timeoutMs: 5_000,
  maxRows: 10_000,
  /** Consultas analíticas montadas pelo servidor (nunca SQL do modelo): resultado agregado maior. */
  analyticMaxRows: 200_000,
  /** Tempo por consulta do estudo completo aprovado (PRD seção 8.9). */
  analyticTimeoutMs: 20_000,
  memoryLimit: "1GB",
  threads: 2,
} as const;

export class QueryRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryRejectedError";
  }
}

export class QueryTimeoutError extends Error {
  constructor(ms: number) {
    super(`Consulta interrompida após ${ms} ms.`);
    this.name = "QueryTimeoutError";
  }
}

/** Espera máxima pelas consultas em curso numa instância que sai (cada uma dura até 20 s). */
const CLOSE_AFTER_MS = 60_000;

/** Instância com a contagem de consultas em curso (P0-05). */
type Tracked = { instance: Promise<DuckDBInstance>; leases: LeaseCounter };

/** Fecha a instância que saiu de uso assim que as consultas em curso nela terminarem. */
async function retire(t: Tracked): Promise<void> {
  await t.leases.idle(CLOSE_AFTER_MS);
  await t.instance.then((i) => i.closeSync()).catch(() => {});
}

let core: (Tracked & { path: string }) | null = null;

/**
 * Instância usada pela consulta, já com a consulta contada (a contagem começa no mesmo instante
 * da escolha, para a instância não fechar entre a escolha e a conexão). Quando a versão do banco
 * muda (source.ts relê o ponteiro), a instância do núcleo é recriada sobre o arquivo novo; a do
 * estudo, que anexa o núcleo, é reconstruída com as mesmas fontes Study na primeira consulta
 * depois da troca.
 */
async function acquireInstance(): Promise<{ instance: Promise<DuckDBInstance>; release: () => void }> {
  const source = await resolveDbSource();
  if (extended && extended.corePath !== source.path) {
    await loadStudySources(extended.entries).catch(() => {});
  }
  const t: Tracked = extended?.corePath === source.path ? extended : getCore(source.path);
  return { instance: t.instance, release: t.leases.acquire() };
}

function getCore(target: string): Tracked {
  if (core?.path === target) return core;
  // As travas valem para a instância inteira: `lock_configuration` é global no DuckDB,
  // então tudo é definido aqui, na criação, e nenhuma conexão consegue alterar depois.
  const instance = DuckDBInstance.create(target, {
    access_mode: "READ_ONLY",
    threads: String(LIMITS.threads),
    memory_limit: LIMITS.memoryLimit,
    enable_external_access: "false",
    autoinstall_known_extensions: "false",
    autoload_known_extensions: "false",
    lock_configuration: "true",
  });
  const previous = core;
  const next = { path: target, instance, leases: new LeaseCounter() };
  core = next;
  // A anterior só fecha depois que a nova abriu; se a nova falhar, a anterior volta a valer e a
  // próxima requisição tenta de novo.
  instance.then(
    () => {
      if (previous) void retire(previous);
    },
    () => {
      if (core === next) core = previous;
    },
  );
  return next;
}

/** Tipos de coluna e dimensões automáticas de uma fonte Study carregada. */
export type StudyMeta = {
  columnTypes: Record<string, string>;
  dimensions: Record<string, string>;
  coverage: Record<string, number>;
  /** testes de conteúdo na carga (P2-04); ausente se a leitura falhou */
  quality?: StudyQuality;
};

type Extended = Tracked & { key: string; corePath: string; entries: StudyEntry[]; meta: Promise<Map<string, StudyMeta>> };
let extended: Extended | null = null;
let building: Promise<unknown> = Promise.resolve();

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;

/**
 * Banco do estudo com fontes da camada Study (Roadmap, M5). Instância em memória que:
 * 1. anexa o banco curado em modo somente leitura e o espelha no esquema principal;
 * 2. cria uma view por fonte Study sobre o arquivo local (sem colunas pessoais) e estende
 *    `events` e `signals` com as linhas dessas fontes, no mesmo formato do núcleo;
 * 3. só então trava: leitura de arquivos restrita ao diretório da camada Study, acesso externo
 *    desligado e configuração travada. Todo SQL do modelo roda depois da trava, como no núcleo
 *    (uma instrução SELECT, tempo e linhas limitados).
 */
export async function buildStudyInstance(
  corePath: string,
  files: readonly { entry: StudyEntry; path: string }[],
  studyDir: string = STUDY_DIR,
): Promise<{ instance: DuckDBInstance; meta: Map<string, StudyMeta> }> {
  const instance = await DuckDBInstance.create(":memory:", {
    threads: String(LIMITS.threads),
    memory_limit: LIMITS.memoryLimit,
    temp_directory: path.join(os.tmpdir(), "tdi-spill").replaceAll("\\", "/"),
    autoinstall_known_extensions: "false",
    autoload_known_extensions: "false",
  });
  const meta = new Map<string, StudyMeta>();
  const c = await instance.connect();
  try {
    await c.run(`ATTACH ${lit(corePath.replaceAll("\\", "/"))} AS core (READ_ONLY)`);
    const core = (
      await c.runAndReadAll(
        `SELECT table_name AS name FROM duckdb_tables() WHERE database_name = 'core' AND schema_name = 'main'
         UNION SELECT view_name FROM duckdb_views() WHERE database_name = 'core' AND schema_name = 'main' AND NOT internal`,
      )
    ).getRowObjectsJson().map((r) => String(r.name));
    for (const t of core) {
      if (t === "events" || t === "signals") continue;
      await c.run(`CREATE VIEW main.${quote(t)} AS SELECT * FROM core.main.${quote(t)}`);
    }
    const events = [`SELECT * FROM core.main.events`];
    const signals = [`SELECT * FROM core.main.signals`];
    for (const { entry, path: file } of files) {
      if (core.includes(entry.name)) continue;
      const src = `read_parquet(${lit(file)})`;
      const described = (await c.runAndReadAll(`DESCRIBE SELECT * FROM ${src}`)).getRowObjectsJson();
      const cols = exposedColumns(described.map((r) => ({ name: String(r.column_name), type: String(r.column_type) })));
      const text = cols.filter((x) => x.type.startsWith("VARCHAR")).slice(0, 60);
      let stats: ColumnStats[] = [];
      if (text.length) {
        const row = (
          await c.runAndReadAll(
            `SELECT ${text.map((x, i) => `approx_count_distinct(${quote(x.name)}) AS d${i}, count(${quote(x.name)}) AS f${i}`).join(", ")} FROM ${src}`,
          )
        ).getRowObjectsJson()[0];
        stats = text.map((x, i) => ({ name: x.name, type: x.type, distinct: Number(row[`d${i}`]), filled: Number(row[`f${i}`]) }));
      }
      const dimensions = pickDimensions(stats, entry.rows);
      // Testes de conteúdo (P2-04): uma leitura a mais do arquivo, antes da trava. Falha aqui não
      // impede a carga; a fonte só fica sem o resultado dos testes.
      let quality: StudyQuality | undefined;
      try {
        const q = (await c.runAndReadAll(qualitySql(file.replaceAll("\\", "/")))).getRowObjectsJson()[0];
        quality = qualityIssues(Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Number(v)])) as QualityCounts);
      } catch (error) {
        console.error("study_quality", entry.name, error);
      }
      await c.run(viewSql(entry, file.replaceAll("\\", "/"), cols));
      const types = (await c.runAndReadAll(`DESCRIBE ${quote(entry.name)}`)).getRowObjectsJson();
      meta.set(entry.name, {
        columnTypes: Object.fromEntries(types.map((r) => [String(r.column_name), String(r.column_type)])),
        dimensions,
        coverage: Object.fromEntries(stats.filter((s) => s.name in dimensions).map((s) => [s.name, entry.rows ? s.filled / entry.rows : 0])),
        quality,
      });
      events.push(`SELECT * FROM (${eventsSelect(entry)})`);
      signals.push(`SELECT * FROM (${signalsSelect(entry, dimensions)})`);
    }
    await c.run(`CREATE VIEW main.events AS ${events.join("\nUNION ALL BY NAME\n")}`);
    await c.run(`CREATE VIEW main.signals AS ${signals.join("\nUNION ALL BY NAME\n")}`);
    await c.run(`SET allowed_directories = [${lit(studyDir.replace(/\/?$/, "/"))}]`);
    await c.run("SET enable_external_access = false");
    await c.run("SET lock_configuration = true");
  } catch (error) {
    c.closeSync();
    instance.closeSync();
    throw error;
  }
  c.closeSync();
  return { instance, meta };
}

/**
 * Garante as fontes Study pedidas e passa a usar um banco que as inclui, junto com as que já
 * estavam carregadas e continuam no disco. Devolve os tipos e dimensões de cada fonte Study.
 */
export function loadStudySources(entries: readonly StudyEntry[]): Promise<Map<string, StudyMeta>> {
  const job = building.then(async () => {
    if (!entries.length) return extended ? extended.meta : new Map<string, StudyMeta>();
    // Arquivos que saem do disco para abrir espaço deixam antes o banco em uso: a instância é
    // refeita sem eles e a anterior fecha quando as consultas em curso terminarem. Só então o
    // arquivo é apagado, e nenhuma consulta encontra uma view sobre um arquivo que sumiu.
    await ensureStudyFiles(entries, async (paths) => {
      if (!extended) return;
      const gone = new Set(paths);
      const kept = extended.entries.filter((e) => !gone.has(localFile(e)));
      if (kept.length === extended.entries.length) return;
      const previous = extended;
      await swapExtended(kept);
      await retire(previous);
    });
    const byName = new Map([...(extended?.entries ?? []), ...entries].map((e) => [e.name, e]));
    return (await swapExtended([...byName.values()])) ?? new Map<string, StudyMeta>();
  });
  building = job.catch(() => {});
  return job;
}

/**
 * Passa a usar um banco do estudo com as fontes de `wanted` presentes no disco (sem nenhuma, só o
 * núcleo). A instância anterior fecha quando as consultas em curso nela terminarem.
 */
async function swapExtended(wanted: readonly StudyEntry[]): Promise<Map<string, StudyMeta> | null> {
  const present = await presentStudyFiles(wanted);
  const list = wanted.filter((e) => present.has(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  // A versão do núcleo entra na chave: banco novo, instância do estudo nova.
  const source = await resolveDbSource();
  const key = [source.path, ...list.map((e) => `${e.name}:${present.get(e.name)}`)].join("|");
  if (extended?.key === key) return extended.meta;
  const previous = extended;
  if (!list.length) {
    extended = null;
    if (previous) void retire(previous);
    return null;
  }
  const built = buildStudyInstance(source.path, list.map((entry) => ({ entry, path: present.get(entry.name)! })));
  const next: Extended = {
    key,
    corePath: source.path,
    entries: list,
    instance: built.then((b) => b.instance),
    meta: built.then((b) => b.meta),
    leases: new LeaseCounter(),
  };
  await next.meta;
  extended = next;
  if (previous) void retire(previous);
  return next.meta;
}

/** Fontes Study carregadas no banco em uso (para a rota de saúde). */
export function loadedStudySources(): string[] {
  return extended?.entries.map((e) => e.name) ?? [];
}

/** Abre uma conexão nova numa instância já travada; `release` encerra a contagem da consulta. */
async function openLockedConnection(): Promise<{ connection: DuckDBConnection; release: () => void }> {
  const { instance, release } = await acquireInstance();
  try {
    return { connection: await (await instance).connect(), release };
  } catch (error) {
    release();
    throw error;
  }
}

export type QueryResult = {
  columns: string[];
  rows: Record<string, Json>[];
  truncated: boolean;
  elapsedMs: number;
};

/** Garante uma única instrução, do tipo SELECT. */
async function assertSingleSelect(connection: DuckDBConnection, sql: string) {
  const extracted = await connection.extractStatements(sql);
  if (extracted.count !== 1) {
    throw new QueryRejectedError(
      `Envie exatamente uma instrução SQL (recebidas: ${extracted.count}).`,
    );
  }
  const prepared = await extracted.prepare(0);
  if (prepared.statementType !== StatementType.SELECT) {
    throw new QueryRejectedError("Apenas consultas SELECT são permitidas.");
  }
}

/**
 * Executa uma consulta de leitura com os limites da plataforma.
 * O SQL é envolvido num LIMIT externo (maxRows + 1) para detectar truncamento.
 */
type QueryOptions = {
  timeoutMs?: number;
  maxRows?: number;
  signal?: AbortSignal;
  /** Valores dos marcadores `?` (consultas prontas); nunca concatene valores no SQL. */
  params?: DuckDBValue[];
};

export function runReadOnlyQuery(sql: string, options: QueryOptions = {}): Promise<QueryResult> {
  return runLimited(sql, options, LIMITS.maxRows);
}

/**
 * Consultas dos métodos analíticos, montadas pelo servidor com parâmetros. Mesmas travas
 * (somente leitura, uma instrução SELECT, interrupção por tempo); muda só o teto de linhas do
 * resultado, que aqui é agregado por unidade e período, e o tempo máximo (20 s, PRD 8.9).
 */
export function runAnalyticQuery(sql: string, options: QueryOptions = {}): Promise<QueryResult> {
  return runLimited(sql, { ...options, timeoutMs: Math.min(options.timeoutMs ?? LIMITS.timeoutMs, LIMITS.analyticTimeoutMs) }, LIMITS.analyticMaxRows);
}

async function runLimited(sql: string, options: QueryOptions, cap: number): Promise<QueryResult> {
  const timeoutMs = options.timeoutMs ?? LIMITS.timeoutMs;
  const maxRows = Math.min(options.maxRows ?? cap, cap);
  const trimmed = sql.trim().replace(/;\s*$/, "");

  const { connection, release } = await openLockedConnection();
  try {
    await assertSingleSelect(connection, trimmed);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      connection.interrupt();
    }, timeoutMs);
    const onAbort = () => connection.interrupt();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const started = performance.now();
    try {
      const reader = await connection.runAndReadAll(
        `SELECT * FROM (${trimmed}) AS q LIMIT ${maxRows + 1}`,
        options.params,
      );
      const rows = reader.getRowObjectsJson();
      const truncated = rows.length > maxRows;
      return {
        columns: reader.columnNames(),
        rows: truncated ? rows.slice(0, maxRows) : rows,
        truncated,
        elapsedMs: Math.round(performance.now() - started),
      };
    } catch (error) {
      if (timedOut) throw new QueryTimeoutError(timeoutMs);
      throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  } finally {
    connection.closeSync();
    release();
  }
}
