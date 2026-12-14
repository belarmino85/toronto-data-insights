/**
 * Tabela de dados brutos do estudo (aba Dados): os registros de uma fonte, com colunas escolhidas,
 * filtro avançado (condições em grupos E/OU), ordenação e páginas. O usuário nunca escreve SQL:
 * edita uma ficha (TableSpec) e o código escreve uma única consulta SELECT, com colunas só do
 * catálogo, sempre entre aspas, e valores só como parâmetros. O banco continua impondo os limites
 * (somente leitura, sem acesso externo, tempo e linhas).
 * Funções puras, usadas no navegador (validação, rótulos) e no servidor (SQL).
 */

import { I18nError, m, tr, type Lang, type Vars } from "../i18n/index.ts";
import { periodEnd, periodStart, quoteIdent, type Query } from "./builders.ts";

export const COND_OPS = [
  "eq",
  "ne",
  "in",
  "not_in",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "empty",
  "not_empty",
] as const;
export type CondOp = (typeof COND_OPS)[number];

export type Kind = "num" | "date" | "bool" | "text" | "h3";

export const OP_LABEL: Record<CondOp, string> = {
  eq: m("igual a"),
  ne: m("diferente de"),
  in: m("é um de"),
  not_in: m("não é nenhum de"),
  contains: m("contém"),
  not_contains: m("não contém"),
  starts_with: m("começa com"),
  ends_with: m("termina com"),
  gt: m("maior que"),
  gte: m("maior ou igual a"),
  lt: m("menor que"),
  lte: m("menor ou igual a"),
  between: m("entre"),
  empty: m("está vazio"),
  not_empty: m("está preenchido"),
};

/** Operadores que fazem sentido para cada tipo de coluna, na ordem do seletor. */
export const OPS_BY_KIND: Record<Kind, CondOp[]> = {
  text: ["contains", "eq", "ne", "in", "not_in", "not_contains", "starts_with", "ends_with", "empty", "not_empty"],
  num: ["eq", "ne", "gt", "gte", "lt", "lte", "between", "in", "not_in", "empty", "not_empty"],
  date: ["between", "gte", "lte", "gt", "lt", "eq", "empty", "not_empty"],
  bool: ["eq", "empty", "not_empty"],
  h3: ["eq", "in", "not_in", "empty", "not_empty"],
};

export const NO_VALUE: readonly CondOp[] = ["empty", "not_empty"];
export const LIST_OPS: readonly CondOp[] = ["in", "not_in"];

export type Cond = { column: string; op: CondOp; value?: string | number; value2?: string | number; values?: (string | number)[] };
export type Group = { join: "and" | "or"; items: (Cond | Group)[] };
export type SortKey = { column: string; desc?: boolean };

export type TableSpec = {
  dataset: string;
  /** colunas visíveis, na ordem; vazio = todas */
  columns?: string[];
  where?: Group;
  sort?: SortKey[];
  /** recorte do topo, aplicado pelos eixos comuns (ward e data do evento) */
  ward?: string;
  from?: string;
  to?: string;
  offset?: number;
  limit?: number;
};

export const PAGE_SIZE = 100;
export const MAX_OFFSET = 100_000;
export const MAX_CONDS = 30;
export const MAX_DEPTH = 3;
export const MAX_SORT = 3;
export const MAX_LIST = 100;
export const MAX_VALUE = 200;
/** texto mostrado na grade; a ficha do registro e o CSV trazem o campo inteiro */
export const TEXT_CUT = 300;
export const CSV_ROWS = 10_000;

/** Erro de validação da tabela (mensagem traduzível, ver I18nError). */
export class TableError extends I18nError {
  constructor(key: string, vars?: Vars, translate: string[] = []) {
    super(key, vars, translate);
    this.name = "TableError";
  }
}

export type TableDs = {
  name: string;
  idColumn: string | null;
  origin?: "curated" | "study";
  columnTypes: Record<string, string>;
};

const NUMERIC = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|REAL|DECIMAL)/i;
const DATE = /^(DATE|TIMESTAMP)/i;
const SHOWN = /^(VARCHAR|TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|REAL|DECIMAL|BOOLEAN|DATE|TIMESTAMP)(\(\d+(,\s*\d+)?\)| WITH TIME ZONE)?$/i;

export function kindOf(name: string, type: string): Kind {
  if (/^h3(_\d+)?$/i.test(name) && NUMERIC.test(type)) return "h3";
  if (NUMERIC.test(type)) return "num";
  if (DATE.test(type)) return "date";
  if (/^BOOLEAN/i.test(type)) return "bool";
  return "text";
}

/** Colunas que a grade pode mostrar: tipos simples, sem colunas de controle nem geometria bruta. */
export function tableColumns(ds: Pick<TableDs, "columnTypes">): { name: string; type: string; kind: Kind }[] {
  return Object.entries(ds.columnTypes)
    .filter(([name, type]) => !name.startsWith("_") && name !== "geometry" && SHOWN.test(type))
    .map(([name, type]) => ({ name, type, kind: kindOf(name, type) }));
}

const isGroup = (x: unknown): x is Group => Boolean(x) && typeof x === "object" && "items" in (x as object);
const isScalar = (v: unknown): v is string | number => (typeof v === "string" && v.length <= MAX_VALUE) || (typeof v === "number" && Number.isFinite(v));

/** Confere a ficha contra as colunas da fonte e devolve uma cópia limpa (o que vem do navegador não é confiável). */
export function parseTableSpec(raw: unknown, ds: TableDs): TableSpec {
  if (!raw || typeof raw !== "object") throw new TableError("Ficha da tabela inválida.");
  const r = raw as Record<string, unknown>;
  if (r.dataset !== ds.name) throw new TableError("A ficha não é desta fonte.");
  const cols = new Map(tableColumns(ds).map((c) => [c.name, c]));
  const known = (c: unknown, what: string): string => {
    if (typeof c !== "string" || !cols.has(c)) throw new TableError("Coluna desconhecida em {onde}: {coluna}.", { onde: what, coluna: String(c).slice(0, 60) });
    return c;
  };
  const out: TableSpec = { dataset: ds.name };

  if (r.columns !== undefined) {
    if (!Array.isArray(r.columns) || r.columns.length > cols.size) throw new TableError("Lista de colunas inválida.");
    out.columns = [...new Set(r.columns.map((c) => known(c, "colunas")))];
  }

  let count = 0;
  const group = (g: unknown, depth: number): Group => {
    if (!isGroup(g) || (g.join !== "and" && g.join !== "or") || !Array.isArray(g.items)) throw new TableError("Grupo de filtro inválido.");
    if (depth > MAX_DEPTH) throw new TableError("Filtro com mais de {n} níveis de grupo.", { n: MAX_DEPTH });
    const items = g.items.map((it): Cond | Group => {
      if (isGroup(it)) return group(it, depth + 1);
      if (++count > MAX_CONDS) throw new TableError("Filtro com mais de {n} condições.", { n: MAX_CONDS });
      return cond(it);
    });
    return { join: g.join, items };
  };
  const cond = (c: unknown): Cond => {
    if (!c || typeof c !== "object") throw new TableError("Condição inválida.");
    const x = c as Record<string, unknown>;
    const column = known(x.column, "filtro");
    const op = x.op as CondOp;
    if (!(COND_OPS as readonly string[]).includes(op)) throw new TableError("Operador desconhecido: {op}.", { op: String(x.op).slice(0, 20) });
    if (!OPS_BY_KIND[cols.get(column)!.kind].includes(op)) throw new TableError("\"{op}\" não se aplica à coluna {coluna}.", { op: OP_LABEL[op], coluna: column }, ["op"]);
    const res: Cond = { column, op };
    if (NO_VALUE.includes(op)) return res;
    if (LIST_OPS.includes(op)) {
      if (!Array.isArray(x.values) || x.values.length === 0 || x.values.length > MAX_LIST || !x.values.every(isScalar)) {
        throw new TableError("\"{op}\" em {coluna} precisa de 1 a {n} valores.", { op: OP_LABEL[op], coluna: column, n: MAX_LIST }, ["op"]);
      }
      res.values = x.values as (string | number)[];
      return res;
    }
    if (!isScalar(x.value) || x.value === "") throw new TableError("\"{op}\" em {coluna} precisa de um valor.", { op: OP_LABEL[op], coluna: column }, ["op"]);
    res.value = x.value;
    if (op === "between") {
      if (!isScalar(x.value2) || x.value2 === "") throw new TableError("\"entre\" em {coluna} precisa de dois valores.", { coluna: column });
      res.value2 = x.value2;
    }
    return res;
  };
  if (r.where !== undefined) {
    const g = group(r.where, 1);
    if (g.items.length) out.where = g;
  }

  if (r.sort !== undefined) {
    if (!Array.isArray(r.sort) || r.sort.length > MAX_SORT) throw new TableError("Ordene por até {n} colunas.", { n: MAX_SORT });
    out.sort = r.sort.map((s) => {
      const k = s as Record<string, unknown>;
      return { column: known(k?.column, "ordenação"), ...(k?.desc === true ? { desc: true } : {}) };
    });
  }

  for (const k of ["ward", "from", "to"] as const) {
    const v = r[k];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v !== "string") throw new TableError("Recorte inválido.");
    if (k === "ward" && !/^\d{2}$/.test(v)) throw new TableError("Ward inválido.");
    if (k !== "ward") periodStart(v);
    out[k] = v;
  }
  const offset = Number(r.offset ?? 0);
  const limit = Number(r.limit ?? PAGE_SIZE);
  if (!Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET) throw new TableError("Páginas vão até o registro {n}; filtre para chegar mais perto.", { n: MAX_OFFSET });
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE) throw new TableError("Tamanho de página inválido.");
  out.offset = offset;
  out.limit = limit;
  return out;
}

/** Quantas condições a ficha tem (para o rótulo do botão de filtro). */
export function countConds(g: Group | undefined): number {
  if (!g) return 0;
  return g.items.reduce((n, it) => n + (isGroup(it) ? countConds(it) : 1), 0);
}

const col = (c: string) => `b.${quoteIdent(c)}`;

function condSql(c: Cond, kind: Kind, params: Query["params"]): string {
  const e = col(c.column);
  const txt = `lower(CAST(${e} AS VARCHAR))`;
  const low = (v: string | number) => String(v).toLowerCase();
  const num = (v: string | number) => {
    const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
    if (!Number.isFinite(n)) throw new TableError("{coluna} é numérica: \"{valor}\" não é número.", { coluna: c.column, valor: String(v).slice(0, 40) });
    return n;
  };
  const date = (v: string | number, end: boolean) => {
    try {
      return end ? periodEnd(String(v)) : periodStart(String(v));
    } catch {
      throw new TableError("{coluna} é data: use AAAA, AAAA-MM ou AAAA-MM-DD.", { coluna: c.column });
    }
  };
  const d = `CAST(${e} AS DATE)`;
  const h3 = `lower(hex(${e}))`;

  switch (c.op) {
    case "empty":
      return kind === "text" ? `(${e} IS NULL OR trim(CAST(${e} AS VARCHAR)) = '')` : `${e} IS NULL`;
    case "not_empty":
      return kind === "text" ? `(${e} IS NOT NULL AND trim(CAST(${e} AS VARCHAR)) <> '')` : `${e} IS NOT NULL`;
    case "contains":
    case "not_contains":
    case "starts_with":
    case "ends_with": {
      params.push(low(c.value!));
      const fn = c.op === "starts_with" ? "starts_with" : c.op === "ends_with" ? "suffix" : "contains";
      const s = `${fn}(${txt}, ?)`;
      return c.op === "not_contains" ? `(${e} IS NULL OR NOT ${s})` : s;
    }
    case "eq":
    case "ne": {
      let s: string;
      if (kind === "num") {
        params.push(num(c.value!));
        s = `${e} = ?`;
      } else if (kind === "date") {
        params.push(date(c.value!, false), date(c.value!, true));
        s = `${d} BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)`;
      } else if (kind === "h3") {
        params.push(low(c.value!));
        s = `${h3} = ?`;
      } else {
        params.push(low(c.value!));
        s = `${txt} = ?`;
      }
      return c.op === "ne" ? `(${e} IS NULL OR NOT (${s}))` : s;
    }
    case "in":
    case "not_in": {
      const vals = c.values!.map((v) => (kind === "num" ? num(v) : low(v)));
      params.push(...vals);
      const s = `${kind === "num" ? e : kind === "h3" ? h3 : txt} IN (${vals.map(() => "?").join(", ")})`;
      return c.op === "not_in" ? `(${e} IS NULL OR NOT (${s}))` : s;
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const op = { gt: ">", gte: ">=", lt: "<", lte: "<=" }[c.op];
      if (kind === "num") {
        params.push(num(c.value!));
        return `${e} ${op} ?`;
      }
      if (kind === "date") {
        // "maior que 2024" é depois do fim de 2024; "menor que 2024" é antes do início
        params.push(date(c.value!, c.op === "gt" || c.op === "lte"));
        return `${d} ${op} CAST(? AS DATE)`;
      }
      params.push(String(c.value));
      return `CAST(${e} AS VARCHAR) ${op} ?`;
    }
    case "between": {
      if (kind === "num") {
        const [a, b] = [num(c.value!), num(c.value2!)].sort((x, y) => x - y);
        params.push(a, b);
        return `${e} BETWEEN ? AND ?`;
      }
      if (kind === "date") {
        const [a, b] = [String(c.value), String(c.value2)].sort();
        params.push(date(a, false), date(b, true));
        return `${d} BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)`;
      }
      params.push(String(c.value), String(c.value2));
      return `CAST(${e} AS VARCHAR) BETWEEN ? AND ?`;
    }
  }
}

function groupSql(g: Group, kinds: Map<string, Kind>, params: Query["params"]): string {
  const parts = g.items.map((it) => (isGroup(it) ? groupSql(it, kinds, params) : condSql(it, kinds.get(it.column) ?? "text", params)));
  if (parts.length === 0) return "TRUE";
  return parts.length === 1 ? parts[0] : `(${parts.join(g.join === "and" ? " AND " : " OR ")})`;
}

/**
 * Relação e condições comuns à página, à contagem, ao perfil e ao CSV. O recorte usa os eixos:
 * nas fontes automáticas, as colunas ward e period da própria view; nas curadas, o núcleo de
 * eventos (como as consultas estruturadas), unido só quando há recorte.
 */
function baseAndWhere(spec: TableSpec, ds: TableDs, params: Query["params"]): { from: string; where: string[]; tiebreak: string } {
  const study = ds.origin === "study";
  const recorte = Boolean(spec.ward || spec.from || spec.to);
  const where: string[] = [];
  let from: string;
  let ward = "";
  let t = "";
  if (study) {
    from = `SELECT * FROM ${quoteIdent(ds.name)}`;
    ward = `b."ward"`;
    t = `CAST(b."period" AS DATE)`;
  } else if (recorte && ds.idColumn) {
    params.push(ds.name);
    from = `SELECT a.*, a.rowid AS _ordem, ev._ward, ev._t FROM ${quoteIdent(ds.name)} a
  LEFT JOIN (SELECT event_id, any_value(ward) AS _ward, min(t_start) AS _t FROM events WHERE dataset = ? GROUP BY event_id) ev
    ON ev.event_id = CAST(a.${quoteIdent(ds.idColumn)} AS VARCHAR)`;
    ward = "b._ward";
    t = "b._t";
  } else {
    if (recorte) throw new TableError("{fonte} não está nos eixos comuns: desligue o recorte do topo para ver os registros.", { fonte: ds.name });
    from = `SELECT a.*, a.rowid AS _ordem FROM ${quoteIdent(ds.name)} a`;
  }
  if (spec.ward) {
    where.push(`${ward} = ?`);
    params.push(spec.ward);
  }
  if (spec.from) {
    where.push(`${t} >= CAST(? AS DATE)`);
    params.push(periodStart(spec.from));
  }
  if (spec.to) {
    where.push(`${t} <= CAST(? AS DATE)`);
    params.push(periodEnd(spec.to));
  }
  const kinds = new Map(tableColumns(ds).map((c) => [c.name, c.kind]));
  if (spec.where?.items.length) where.push(groupSql(spec.where, kinds, params));
  const tiebreak = study ? (ds.idColumn ? col(ds.idColumn) : "1") : "b._ordem";
  return { from, where, tiebreak };
}

const whereSql = (w: string[]) => (w.length ? `\nWHERE ${w.join("\n  AND ")}` : "");

function projection(spec: TableSpec, ds: TableDs, cutText: boolean): { list: string; columns: { name: string; type: string; kind: Kind }[] } {
  const all = tableColumns(ds);
  const columns = spec.columns?.length ? spec.columns.map((n) => all.find((c) => c.name === n)!).filter(Boolean) : all;
  const expr = (c: { name: string; kind: Kind }) => {
    const e = col(c.name);
    if (c.kind === "h3") return `lower(hex(${e}))`;
    if (c.kind === "date") return `CAST(${e} AS VARCHAR)`;
    if (c.kind === "num" && /^(BIGINT|HUGEINT|UBIGINT|UHUGEINT|DECIMAL)/i.test(ds.columnTypes[c.name])) return `CAST(${e} AS VARCHAR)`;
    if (c.kind === "text" && cutText) return `left(CAST(${e} AS VARCHAR), ${TEXT_CUT})`;
    return e;
  };
  return { list: columns.map((c) => `${expr(c)} AS ${quoteIdent(c.name)}`).join(", "), columns };
}

/** Chave de cada linha da página, para abrir a ficha do registro (não é coluna da fonte). */
export const ROW_KEY = "__linha";

export type TableQueries = { page: Query; count: Query; columns: { name: string; type: string; kind: Kind }[] };

/** Página (com ordenação estável) e contagem das linhas filtradas. */
export function buildTableQueries(spec: TableSpec, ds: TableDs): TableQueries {
  const pp: Query["params"] = [];
  const { from, where, tiebreak } = baseAndWhere(spec, ds, pp);
  const { list, columns } = projection(spec, ds, true);
  const order = [...(spec.sort ?? []).map((s) => `${col(s.column)} ${s.desc ? "DESC" : "ASC"} NULLS LAST`), tiebreak].join(", ");
  const page = {
    sql: `SELECT ${list}, CAST(${tiebreak} AS VARCHAR) AS ${quoteIdent(ROW_KEY)}\nFROM (${from}) b${whereSql(where)}\nORDER BY ${order}\nLIMIT ${spec.limit ?? PAGE_SIZE} OFFSET ${spec.offset ?? 0}`,
    params: pp,
  };
  const cp: Query["params"] = [];
  const c = baseAndWhere(spec, ds, cp);
  const count = { sql: `SELECT CAST(count(*) AS DOUBLE) AS n\nFROM (${c.from}) b${whereSql(c.where)}`, params: cp };
  return { page, count, columns };
}

/** Linhas filtradas para o CSV: texto inteiro, mesma ordem da grade. */
export function buildCsvQuery(spec: TableSpec, ds: TableDs): Query & { columns: string[] } {
  const params: Query["params"] = [];
  const { from, where, tiebreak } = baseAndWhere(spec, ds, params);
  const { list, columns } = projection(spec, ds, false);
  const order = [...(spec.sort ?? []).map((s) => `${col(s.column)} ${s.desc ? "DESC" : "ASC"} NULLS LAST`), tiebreak].join(", ");
  return { sql: `SELECT ${list}\nFROM (${from}) b${whereSql(where)}\nORDER BY ${order}`, params, columns: columns.map((c) => c.name) };
}

/** Eixos comuns para cruzar seleções salvas de fontes diferentes (nunca o registro). */
export const SELECTION_AXES = ["ward", "h3", "month", "centreline"] as const;
export type SelectionAxis = (typeof SELECTION_AXES)[number];

/**
 * Registros de uma seleção salva contados por um eixo comum: uma linha por chave (ward, célula
 * H3 em hexadecimal, mês AAAA-MM ou trecho de via), mais a linha de chave nula (registros sem esse
 * eixo). Nas fontes curadas o eixo vem do núcleo de eventos; nas automáticas, da própria view.
 */
export function buildAxisCountQuery(spec: TableSpec, ds: TableDs, by: SelectionAxis): Query {
  const study = ds.origin === "study";
  if (!study && !ds.idColumn) throw new TableError("{fonte} não está nos eixos comuns: a seleção não cruza com outras fontes.", { fonte: ds.name });
  if (study && by === "centreline") throw new TableError("{fonte} não tem trecho de via: cruze por ward, célula ou mês.", { fonte: ds.name });
  const params: Query["params"] = [];
  let cte = "";
  let key: string;
  let join = "";
  if (study) {
    key = { ward: `b."ward"`, h3: `lower(hex(b."h3_9"))`, month: `strftime(CAST(b."period" AS DATE), '%Y-%m')`, centreline: "NULL" }[by];
  } else {
    params.push(ds.name);
    cte = `WITH ax AS (SELECT event_id, any_value(ward) AS ward, any_value(h3_9) AS h3_9, any_value(centreline_id) AS centreline_id, min(t_start) AS t FROM events WHERE dataset = ? GROUP BY event_id)\n`;
    join = `\nLEFT JOIN ax ON ax.event_id = CAST(${col(ds.idColumn!)} AS VARCHAR)`;
    key = { ward: "ax.ward", h3: "lower(hex(ax.h3_9))", month: "strftime(ax.t, '%Y-%m')", centreline: "CAST(ax.centreline_id AS VARCHAR)" }[by];
  }
  const { from, where } = baseAndWhere({ ...spec, columns: undefined, sort: undefined, offset: undefined, limit: undefined }, ds, params);
  return {
    sql: `${cte}SELECT CAST(${key} AS VARCHAR) AS key, CAST(count(*) AS DOUBLE) AS n\nFROM (${from}) b${join}${whereSql(where)}\nGROUP BY 1\nORDER BY n DESC, key`,
    params,
  };
}

export const HIST_BINS = 12;

/**
 * Perfil de uma coluna sob o filtro atual: preenchimento, distintos, extremos e quartis (números e
 * datas), os valores mais comuns (texto, ward, célula) e um histograma de faixas iguais (números).
 */
export function buildProfileQueries(spec: TableSpec, ds: TableDs, column: string): { stats: Query; top: Query | null; kind: Kind } {
  const info = tableColumns(ds).find((c) => c.name === column);
  if (!info) throw new TableError("Coluna desconhecida: {coluna}.", { coluna: column });
  const e = col(column);
  const sp: Query["params"] = [];
  const s = baseAndWhere(spec, ds, sp);
  const v = info.kind === "h3" ? `lower(hex(${e}))` : e;
  const extra =
    info.kind === "num"
      ? `, CAST(min(${e}) AS DOUBLE) AS min, CAST(max(${e}) AS DOUBLE) AS max, CAST(avg(${e}) AS DOUBLE) AS media,
  CAST(quantile_cont(${e}, 0.25) AS DOUBLE) AS q1, CAST(median(${e}) AS DOUBLE) AS mediana, CAST(quantile_cont(${e}, 0.75) AS DOUBLE) AS q3`
      : info.kind === "date"
        ? `, CAST(min(${e}) AS VARCHAR) AS min, CAST(max(${e}) AS VARCHAR) AS max`
        : info.kind === "text"
          ? `, CAST(min(length(CAST(${e} AS VARCHAR))) AS DOUBLE) AS min_len, CAST(max(length(CAST(${e} AS VARCHAR))) AS DOUBLE) AS max_len`
          : "";
  const stats = {
    sql: `SELECT CAST(count(*) AS DOUBLE) AS linhas, CAST(count(${e}) AS DOUBLE) AS preenchidas, CAST(approx_count_distinct(${v}) AS DOUBLE) AS distintos${extra}
FROM (${s.from}) b${whereSql(s.where)}`,
    params: sp,
  };
  let top: Query | null = null;
  if (info.kind !== "num" || /(^|_)(year|ano|ward|code|codigo|id)(_|$)/i.test(column)) {
    const tp: Query["params"] = [];
    const t = baseAndWhere(spec, ds, tp);
    top = {
      sql: `SELECT CAST(${v} AS VARCHAR) AS valor, CAST(count(*) AS DOUBLE) AS n
FROM (${t.from}) b${whereSql([...t.where, `${e} IS NOT NULL`])}
GROUP BY 1 ORDER BY n DESC, valor LIMIT 8`,
      params: tp,
    };
  }
  return { stats, top, kind: info.kind };
}

/** Histograma de faixas iguais entre min e max (consulta à parte, depois do perfil). */
export function buildHistogramQuery(spec: TableSpec, ds: TableDs, column: string, min: number, max: number): Query {
  const params: Query["params"] = [];
  const s = baseAndWhere(spec, ds, params);
  const e = `CAST(${col(column)} AS DOUBLE)`;
  if (!Number.isFinite(min) || !Number.isFinite(max)) throw new TableError("Faixa do histograma inválida.");
  const width = (max - min) / HIST_BINS || 1;
  // min e largura vêm do próprio banco (números finitos): literais, para não trocar a ordem dos marcadores
  return {
    sql: `SELECT CAST(least(${HIST_BINS - 1}, floor((${e} - (${min})) / (${width}))) AS INTEGER) AS faixa, CAST(count(*) AS DOUBLE) AS n
FROM (${s.from}) b${whereSql([...s.where, `${col(column)} IS NOT NULL`])}
GROUP BY 1 ORDER BY 1`,
    params,
  };
}

/**
 * Um registro inteiro (texto sem corte), pela chave da linha devolvida na página: a posição na
 * tabela, nas curadas, ou o identificador de linha da view, nas automáticas.
 */
export function buildRecordQuery(ds: TableDs, key: string): Query {
  if (!/^\d{1,12}$/.test(key)) throw new TableError("Registro inválido.");
  const study = ds.origin === "study";
  if (study && !ds.idColumn) throw new TableError("Esta fonte não tem identificador de linha.");
  const cols = tableColumns(ds)
    .map((c) => (c.kind === "h3" ? `lower(hex(b.${quoteIdent(c.name)})) AS ${quoteIdent(c.name)}` : c.kind === "date" || /^(BIGINT|HUGEINT|UBIGINT|UHUGEINT|DECIMAL)/i.test(c.type) ? `CAST(b.${quoteIdent(c.name)} AS VARCHAR) AS ${quoteIdent(c.name)}` : `b.${quoteIdent(c.name)}`))
    .join(", ");
  const from = study ? `SELECT * FROM ${quoteIdent(ds.name)}` : `SELECT a.*, a.rowid AS _ordem FROM ${quoteIdent(ds.name)} a`;
  const where = study ? `b.${quoteIdent(ds.idColumn!)} = CAST(? AS BIGINT)` : "b._ordem = CAST(? AS BIGINT)";
  return { sql: `SELECT ${cols}\nFROM (${from}) b\nWHERE ${where}`, params: [key] };
}

/** O filtro em texto, para o caderno e o relatório: "utility contém "gas" E (a > 1 OU b está vazio)". */
export function descreveFiltro(g: Group | undefined, lang: Lang = "pt"): string {
  if (!g || g.items.length === 0) return "";
  const t = (k: string, v?: Vars) => tr(lang, k, v);
  const parts = g.items.map((it) => {
    if (isGroup(it)) return `(${descreveFiltro(it, lang)})`;
    const q = (v: string | number | undefined) => (typeof v === "number" ? String(v) : `"${String(v ?? "")}"`);
    if (NO_VALUE.includes(it.op)) return `${it.column} ${t(OP_LABEL[it.op])}`;
    if (LIST_OPS.includes(it.op)) return `${it.column} ${t(OP_LABEL[it.op])} ${(it.values ?? []).map(q).join(", ")}`;
    if (it.op === "between") return `${it.column} ${t("entre {a} e {b}", { a: q(it.value), b: q(it.value2) })}`;
    return `${it.column} ${t(OP_LABEL[it.op])} ${q(it.value)}`;
  });
  return parts.join(g.join === "and" ? ` ${t("E")} ` : ` ${t("OU")} `);
}
