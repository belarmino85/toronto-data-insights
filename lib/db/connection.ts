import "server-only";

import {
  DuckDBConnection,
  DuckDBInstance,
  StatementType,
  type DuckDBValue,
  type Json,
} from "@duckdb/node-api";

import { resolveDbSource } from "./source.ts";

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

let instancePromise: Promise<DuckDBInstance> | null = null;

async function getInstance(): Promise<DuckDBInstance> {
  // As travas valem para a instância inteira: `lock_configuration` é global no DuckDB,
  // então tudo é definido aqui, na criação, e nenhuma conexão consegue alterar depois.
  instancePromise ??= resolveDbSource().then((source) =>
    DuckDBInstance.create(source.path, {
      access_mode: "READ_ONLY",
      threads: String(LIMITS.threads),
      memory_limit: LIMITS.memoryLimit,
      enable_external_access: "false",
      autoinstall_known_extensions: "false",
      autoload_known_extensions: "false",
      lock_configuration: "true",
    }),
  );
  instancePromise.catch(() => {
    instancePromise = null;
  });
  return instancePromise;
}

/** Abre uma conexão nova numa instância já travada. */
export async function openLockedConnection(): Promise<DuckDBConnection> {
  const instance = await getInstance();
  return instance.connect();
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

  const connection = await openLockedConnection();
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
  }
}
