/**
 * Fontes da camada Study do lakehouse (Roadmap, M5): datasets já enriquecidos com os eixos comuns
 * (lat/lon, H3 res. 9, ward, período) em `study/<nome>.parquet`, descritos por
 * `study/manifest.json`. O app os carrega sob demanda, como views sobre arquivos locais, ao lado
 * do banco curado. Funções puras: validação do manifesto, ficha do catálogo e SQL das views.
 */

import type { DatasetInfo } from "../catalog.ts";
import { translator, type T } from "../i18n/index.ts";

export type StudyEntry = {
  name: string;
  file: string;
  bytes: number;
  rows: number;
  locatedBy: string | null;
  timeGrain: "month" | "year" | null;
  periodRange: [string | null, string | null];
  coverage: { h3_9: number; ward: number; period: number };
  title: string;
  packageId: string | null;
  builtAt: string;
};

const NAME = /^[a-z0-9_]{1,80}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp01 = (v: unknown) => Math.min(1, Math.max(0, num(v) ?? 0));
const dateOrNull = (v: unknown) => (typeof v === "string" && DATE.test(v.slice(0, 10)) ? v.slice(0, 10) : null);

/**
 * Lê o manifesto publicado pelo lakehouse. Tudo que vira identificador SQL ou caminho passa por
 * validação estrita: nome em `[a-z0-9_]`, arquivo exatamente `study/<nome>.parquet`.
 * Entradas fora do formato são descartadas, não corrigidas.
 */
export function parseStudyManifest(raw: unknown): StudyEntry[] {
  const datasets = (raw as { datasets?: unknown })?.datasets;
  if (!datasets || typeof datasets !== "object") return [];
  const out: StudyEntry[] = [];
  for (const [name, v] of Object.entries(datasets as Record<string, Record<string, unknown>>)) {
    if (!NAME.test(name) || !v || typeof v !== "object") continue;
    if (v.file !== `study/${name}.parquet`) continue;
    const rows = num(v.rows);
    const bytes = num(v.bytes);
    if (!rows || rows < 1 || !bytes || bytes < 1) continue;
    const grain = v.time_grain === "year" ? "year" : v.time_grain === "month" || v.time_grain === "month_text" ? "month" : null;
    const range = Array.isArray(v.period_range) ? v.period_range : [];
    const cov = (v.coverage ?? {}) as Record<string, unknown>;
    out.push({
      name,
      file: v.file,
      bytes,
      rows,
      locatedBy: typeof v.located_by === "string" && v.located_by ? v.located_by : null,
      timeGrain: grain,
      periodRange: [dateOrNull(range[0]), dateOrNull(range[1])],
      coverage: { h3_9: clamp01(cov.h3_9), ward: clamp01(cov.ward), period: clamp01(cov.period) },
      title: typeof v.title === "string" && v.title.trim() ? v.title.trim().slice(0, 160) : name,
      packageId: typeof v.package_id === "string" ? v.package_id.slice(0, 120) : null,
      builtAt: typeof v.built_at_utc === "string" ? v.built_at_utc.slice(0, 40) : "",
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Colunas que a camada Study acrescenta (eixos comuns) e colunas de controle do lakehouse. */
export const STUDY_AXES = ["lat", "lon", "h3_9", "ward", "period"] as const;
export const ROW_ID = "_rid";

/**
 * Defesa em profundidade (regra 7): o lakehouse já remove contatos e identificação de pessoas na
 * camada Study; o app ainda assim não expõe colunas cujo nome indica contato ou pessoa.
 */
const PERSONAL = /(^|_)(contact|contacts|phone|telephone|tel|fax|email|e_mail|first_name|last_name|full_name|surname|owner_name|client_name|applicant|applicant_name|operator_name|person|dob|birth|date_of_birth)(_|$)/i;
export function isPersonalColumn(name: string): boolean {
  return PERSONAL.test(name);
}

const MEMORY_TYPES = /^(VARCHAR|BIGINT|INTEGER|SMALLINT|TINYINT|UBIGINT|UINTEGER|DOUBLE|FLOAT|DECIMAL|BOOLEAN|DATE|TIMESTAMP)/;
/** Colunas da fonte que entram na view: sem pessoais, sem geometria bruta, sem colunas de controle. */
export function exposedColumns(cols: readonly { name: string; type: string }[]): { name: string; type: string }[] {
  return cols.filter(
    (c) =>
      c.name !== "file_row_number" &&
      !c.name.startsWith("_") &&
      c.name !== "geometry" &&
      !isPersonalColumn(c.name) &&
      MEMORY_TYPES.test(c.type),
  );
}

export const quote = (id: string) => `"${id.replaceAll('"', '""')}"`;
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** Data usada como período de quem não tem data de ocorrência: o ano em que a fonte foi lida. */
export function snapshotDate(e: Pick<StudyEntry, "builtAt">): string {
  const y = /^\d{4}/.exec(e.builtAt)?.[0] ?? String(new Date().getUTCFullYear());
  return `${y}-01-01`;
}

const hasTime = (e: StudyEntry) => e.timeGrain !== null && e.coverage.period > 0;
const grainOf = (e: StudyEntry) => (hasTime(e) ? e.timeGrain! : "year");
const periodExpr = (e: StudyEntry) => (hasTime(e) ? "period" : `DATE ${lit(snapshotDate(e))}`);

/** View da fonte: identificador de linha estável, colunas expostas e os eixos comuns. */
export function viewSql(e: StudyEntry, path: string, cols: readonly { name: string }[]): string {
  const list = [`file_row_number AS ${ROW_ID}`, ...cols.map((c) => quote(c.name)), ...STUDY_AXES.map(quote)];
  return `CREATE VIEW ${quote(e.name)} AS SELECT ${list.join(", ")} FROM read_parquet(${lit(path)}, file_row_number = true)`;
}

/** Linhas da fonte no formato da tabela `events` do núcleo. */
export function eventsSelect(e: StudyEntry): string {
  return `SELECT ${lit(e.name)} AS dataset, CAST(${ROW_ID} AS VARCHAR) AS event_id,
  CASE WHEN lat IS NOT NULL THEN 'study' END AS located_by, lat, lon, h3_9, ward,
  CAST(NULL AS BIGINT) AS centreline_id, ${periodExpr(e)} AS t_start, CAST(NULL AS DATE) AS t_end, ${lit(grainOf(e))} AS time_grain
FROM ${quote(e.name)}`;
}

/** Sinais da fonte no formato da tabela `signals`: contagem de registros por célula, ward e cidade. */
export function signalsSelect(e: StudyEntry, dimensions: Record<string, string>): string {
  const grain = grainOf(e);
  const period = `date_trunc(${lit(grain)}, ${periodExpr(e)})`;
  const head = (unit: string, h3: string, ward: string, dim: string, value: string) =>
    `SELECT ${lit(e.name)} AS dataset, 'registros' AS metric, ${lit(unit)} AS unit_type, ${h3} AS h3_9, ${ward} AS ward,
  ${period} AS period, ${lit(grain)} AS period_grain, ${lit(dim)} AS dimension, ${value} AS dim_value, CAST(count(*) AS DOUBLE) AS value
FROM ${quote(e.name)}`;
  const timeOk = hasTime(e) ? "period IS NOT NULL" : "TRUE";
  const parts: string[] = [];
  if (e.locatedBy) {
    parts.push(`${head("h3_9", "h3_9", "CAST(NULL AS VARCHAR)", "_total", "CAST(NULL AS VARCHAR)")} WHERE ${timeOk} AND h3_9 IS NOT NULL GROUP BY ALL`);
    parts.push(`${head("ward", "CAST(NULL AS UBIGINT)", "ward", "_total", "CAST(NULL AS VARCHAR)")} WHERE ${timeOk} AND ward IS NOT NULL GROUP BY ALL`);
  }
  parts.push(`${head("city", "CAST(NULL AS UBIGINT)", "CAST(NULL AS VARCHAR)", "_total", "CAST(NULL AS VARCHAR)")} WHERE ${timeOk} GROUP BY ALL`);
  for (const [dim, column] of Object.entries(dimensions)) {
    const v = `CAST(${quote(column)} AS VARCHAR)`;
    if (e.locatedBy) parts.push(`${head("ward", "CAST(NULL AS UBIGINT)", "ward", dim, v)} WHERE ${timeOk} AND ward IS NOT NULL GROUP BY ALL`);
    parts.push(`${head("city", "CAST(NULL AS UBIGINT)", "CAST(NULL AS VARCHAR)", dim, v)} WHERE ${timeOk} GROUP BY ALL`);
  }
  return parts.join("\nUNION ALL\n");
}

export type ColumnStats = { name: string; type: string; distinct: number; filled: number };

/**
 * Dimensões automáticas: colunas de texto com poucas categorias (2 a 40) e preenchidas em pelo
 * menos metade das linhas; no máximo 5, das mais preenchidas para as menos.
 */
export function pickDimensions(stats: readonly ColumnStats[], rows: number): Record<string, string> {
  const ok = stats
    .filter((s) => s.type.startsWith("VARCHAR") && s.distinct >= 2 && s.distinct <= 40 && rows > 0 && s.filled / rows >= 0.5)
    .filter((s) => !/(^|_)(id|ward|address|addr|street|name|desc|description|comments?|notes?|geo_id|x|y)$/i.test(s.name))
    .sort((a, b) => b.filled - a.filled || a.distinct - b.distinct || a.name.localeCompare(b.name))
    .slice(0, 5);
  return Object.fromEntries(ok.map((s) => [s.name, s.name]));
}

const STOP = new Set([
  "toronto", "dados", "data", "desde", "para", "pela", "pelo", "com", "dos", "das", "por", "municipais", "municipal",
  "cidade", "city", "ativos", "ativas", "atual", "atuais", "lista", "registro", "registros", "arquivo", "camada",
  "pelos", "pelas", "sobre", "entre", "outros", "outras", "todos", "todas", "partir", "anteriores", "fechados", "abertos",
  "atendidos", "atendidas", "ocorrencias", "dados", "informacoes", "resumo", "localizacoes", "locais", "pontos", "camadas",
]);
const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Termos de sugestão tirados do título (as fontes automáticas não têm o campo keywords). */
export function titleKeywords(title: string): string[] {
  const words = strip(title).replace(/\([^)]*\)/g, " ").split(/[^a-z0-9]+/);
  const out: string[] = [];
  for (const w of words) if (w.length >= 5 && !STOP.has(w) && !/^\d+$/.test(w) && !out.includes(w)) out.push(w);
  return out.slice(0, 6);
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Textos da ficha de uma fonte Study num idioma (gerados, não revisados por fonte). */
function studyText(e: StudyEntry, t: T) {
  const time = hasTime(e);
  const snap = snapshotDate(e);
  const notes = [
    t("Fonte automática da camada Study do lakehouse: eixos calculados no lakehouse (ward pela coluna da fonte ou pelo endereço oficial mais frequente na célula H3), sem dicionário de colunas revisado."),
  ];
  if (!e.locatedBy) notes.push(t("Sem localização: só entra em cruzamentos temporais ou por coluna, nunca espaciais."));
  else if (e.coverage.h3_9 < 0.9) notes.push(t("Localização em {pct} dos registros.", { pct: pct(e.coverage.h3_9) }));
  if (e.locatedBy && e.coverage.ward < 0.9) notes.push(t("Ward em {pct} dos registros.", { pct: pct(e.coverage.ward) }));
  if (!time) notes.push(t("Sem data de ocorrência: retrato do momento da leitura ({ano}).", { ano: snap.slice(0, 4) }));
  else if (e.coverage.period < 0.9) notes.push(t("Data em {pct} dos registros.", { pct: pct(e.coverage.period) }));
  return {
    description: e.packageId
      ? t("Dataset do Portal de Dados Abertos de Toronto ({pacote}), carregado da camada Study do lakehouse.", { pacote: e.packageId })
      : t("Dataset do Portal de Dados Abertos de Toronto, carregado da camada Study do lakehouse."),
    coverage_notes: notes,
    refresh: t("verificada três vezes por dia no lakehouse"),
    columns: {
      [ROW_ID]: { description: t("Número da linha no arquivo da fonte (identificador do registro).") },
      ward: { description: t("Ward (25 wards) calculado no lakehouse.") },
      period: { description: time ? t("Mês ou ano do registro, calculado no lakehouse.") : t("Ano da leitura da fonte (sem data de ocorrência).") },
    },
  };
}

/** Ficha do catálogo para uma fonte Study (antes de carregada: sem tipos de coluna nem dimensões). */
export function studyDatasetInfo(e: StudyEntry): DatasetInfo {
  const time = hasTime(e);
  const snap = snapshotDate(e);
  const pt = studyText(e, translator("pt"));
  return {
    name: e.name,
    title: e.title,
    description: pt.description,
    role: "fact",
    origin: "study",
    spatialCoverage: e.locatedBy ? e.coverage.h3_9 : null,
    temporalCoverage: time ? e.coverage.period : null,
    tMin: time ? e.periodRange[0] : snap,
    tMax: time ? e.periodRange[1] : snap,
    strategy: e.locatedBy ? "point" : "none",
    granularity: time ? e.timeGrain! : "year",
    idColumn: ROW_ID,
    metrics: { registros: "count(*)" },
    dimensions: {},
    attributes: {},
    rowCount: e.rows,
    events: e.locatedBy ? Math.round(e.rows * e.coverage.h3_9) : null,
    columnCoverage: {},
    axisColumns: [ROW_ID, ...STUDY_AXES],
    columns: pt.columns,
    columnTypes: {},
    notes: pt.coverage_notes,
    refresh: pt.refresh,
    keywords: titleKeywords(e.title),
    i18n: { en: studyText(e, translator("en")), fr: studyText(e, translator("fr")) },
  };
}

/** Arquivo de fonte Study no disco, com o último uso conhecido. */
export type StudyFile = { path: string; size: number; used: number };

/**
 * Arquivos a remover para caber no orçamento de disco, dos menos usados para os mais usados,
 * poupando `keep` (as fontes do pedido). Conta o que ainda vai ser baixado (`incoming`): remover
 * só até os arquivos presentes caberem deixaria o disco acima do orçamento depois do download.
 */
export function chooseVictims(files: readonly StudyFile[], keep: ReadonlySet<string>, budget: number, incoming = 0): string[] {
  let total = files.reduce((s, f) => s + f.size, 0) + incoming;
  const out: string[] = [];
  for (const f of [...files].sort((a, b) => a.used - b.used)) {
    if (total <= budget) break;
    if (keep.has(f.path)) continue;
    out.push(f.path);
    total -= f.size;
  }
  return out;
}
