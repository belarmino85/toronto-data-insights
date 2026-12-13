/**
 * Consulta estruturada (estudo de jornada, fase D). O modelo descreve o cálculo (medidas,
 * agrupamentos, filtros, período, cruzamento) e o código escreve o SQL:
 * - colunas só do dicionário do dataset, sempre entre aspas; valores só como parâmetros;
 * - cruzamento escolhido pelo eixo (endereço, ward, célula), nunca por nome de rua;
 * - as armadilhas conhecidas viram tratamento automático, registrado em `treatments`:
 *   prazos sem uma das datas ou negativos, anos implausíveis, contagem por registro único;
 * - a contagem de registros usados vai junto do resultado, para dispensar consultas de conferência.
 * Função pura: recebe o catálogo já resolvido e devolve SQL com marcadores `?`.
 */

import type { Concept, DatasetInfo } from "../catalog.ts";
import { I18nError, m as msg, translator, type Lang, type T, type Vars } from "../i18n/index.ts";
import { periodEnd, periodStart, quoteIdent, type Query } from "./builders.ts";

export const MEASURE_OPS = ["count", "count_distinct", "sum", "avg", "median", "p90", "min", "max", "share"] as const;
export const FILTER_OPS = ["eq", "ne", "in", "contains", "gte", "lte", "is_null", "not_null"] as const;
export const VIRTUAL_KEYS = ["ward", "mes", "ano", "celula_h3"] as const;
export const CROSS_AXES = ["endereco", "ward", "celula_h3"] as const;
export const NORMALIZERS = ["area_km2", "road_km", "address_points"] as const;
const NORMALIZER_LABEL: Record<(typeof NORMALIZERS)[number], string> = {
  area_km2: msg("por km²"),
  road_km: msg("por km de via"),
  address_points: msg("por ponto de endereço"),
};

export type MeasureSpec = {
  op: (typeof MEASURE_OPS)[number];
  /** coluna da medida (sum, avg, median, p90, min, max, count_distinct) */
  column?: string;
  /** prazo entre duas colunas de data, no lugar de `column` */
  duration?: { from: string; to: string; unit?: "dias" | "meses" | "anos" };
  /** idade em anos a partir de uma coluna de ano (ex.: ano de construção), no lugar de `column` */
  age_from_year?: string;
};
export type FilterSpec = { column: string; op: (typeof FILTER_OPS)[number]; value?: string | number; values?: (string | number)[] };
export type CrossSpec = {
  dataset: string;
  by: (typeof CROSS_AXES)[number];
  /** "com": só registros que têm par na outra fonte; "sem": só os que não têm */
  mode?: "com" | "sem";
  from?: string;
  to?: string;
  filters?: FilterSpec[];
};
export type QuerySpec = {
  dataset: string;
  measures: MeasureSpec[];
  group_by?: string[];
  filters?: FilterSpec[];
  from?: string;
  to?: string;
  cross?: CrossSpec;
  /** divide a primeira medida pelo tamanho do ward ou da célula agrupada */
  normalize?: (typeof NORMALIZERS)[number];
  limit?: number;
};

export type ColumnRole = "categoria" | "tempo" | "ward" | "celula" | "medida";
export type BuiltQuery = Query & {
  /** `normalized`: medida dividida pelo tamanho da unidade (marca independente do idioma do rótulo) */
  columns: { name: string; label: string; role: ColumnRole; unit?: string; normalized?: boolean }[];
  treatments: string[];
  usedColumns: string[];
  timeKey: boolean;
  /**
   * Saúde do cruzamento (Roadmap P1-04): consulta de uma linha com, por lado, registros no recorte,
   * localizados (com a chave do cruzamento) e com par, e a cardinalidade dos pares. Usa os mesmos
   * parâmetros de `params`.
   */
  health?: { sql: string };
};

export class SpecError extends I18nError {
  constructor(key: string, vars?: Vars, translate: string[] = []) {
    super(key, vars, translate);
    this.name = "SpecError";
  }
}

type Ds = Pick<DatasetInfo, "name" | "title" | "idColumn" | "columns" | "columnTypes" | "role">;

const NUMERIC = /INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC/i;
const DATE = /DATE|TIMESTAMP/i;
const YEAR_NAME = /(^|_)(year|ano)(_|$)|year/i;
const MIN_YEAR = 1800;
const MAX_ROWS = 200;

const VIRTUAL: Record<(typeof VIRTUAL_KEYS)[number], { expr: string; label: string; role: ColumnRole }> = {
  ward: { expr: "b._ward", label: msg("Ward"), role: "ward" },
  mes: { expr: "strftime(date_trunc('month', b._t), '%Y-%m')", label: msg("Mês"), role: "tempo" },
  ano: { expr: "CAST(year(b._t) AS VARCHAR)", label: msg("Ano"), role: "tempo" },
  celula_h3: { expr: "lower(hex(b._h3))", label: "Célula H3", role: "celula" },
};

const isVirtual = (c: string): c is (typeof VIRTUAL_KEYS)[number] => (VIRTUAL_KEYS as readonly string[]).includes(c);

function checkColumn(ds: Ds, column: string, what: string): void {
  if (isVirtual(column)) return;
  if (!(column in ds.columns) && !(column in ds.columnTypes)) {
    const valid = Object.keys(ds.columns).join(", ");
    throw new SpecError("A coluna {coluna} ({uso}) não existe em {fonte}. Colunas: {validas}; eixos: {eixos}.", { coluna: column, uso: what, fonte: ds.name, validas: valid, eixos: VIRTUAL_KEYS.join(", ") }, ["uso"]);
  }
}

const typeOf = (ds: Ds, column: string) => ds.columnTypes[column] ?? "";
const col = (alias: string, column: string) => `${alias}.${quoteIdent(column)}`;
const alias = (s: string) => s.normalize("NFD").replace(/[^\w]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").toLowerCase();

function numericColumns(ds: Ds): string[] {
  return Object.keys(ds.columns).filter((c) => NUMERIC.test(typeOf(ds, c)));
}

function numericExpr(ds: Ds, column: string, treatments: string[], tt: T): { expr: string; guard?: string } {
  checkColumn(ds, column, msg("medida"));
  if (isVirtual(column)) throw new SpecError("{coluna} é um eixo de agrupamento, não uma medida.", { coluna: column });
  const t = typeOf(ds, column);
  const yearText = t && !NUMERIC.test(t) && YEAR_NAME.test(column);
  if (t && !NUMERIC.test(t) && !yearText) {
    throw new SpecError("A coluna {coluna} é {tipo}, não numérica. Colunas numéricas de {fonte}: {colunas}.", {
      coluna: column,
      tipo: t,
      fonte: ds.name,
      colunas: numericColumns(ds).join(", ") || "-",
    });
  }
  // Ano gravado como texto: converte e ignora o que não é número.
  if (yearText) treatments.push(tt("{coluna} está em texto: valores que não são um ano foram ignorados.", { coluna: column }));
  const expr = yearText ? `TRY_CAST(${col("b", column)} AS DOUBLE)` : `CAST(${col("b", column)} AS DOUBLE)`;
  if (YEAR_NAME.test(column)) {
    treatments.push(tt("Anos de {coluna} fora de {de} a {ate} foram excluídos (erros de digitação).", { coluna: column, de: String(MIN_YEAR), ate: String(new Date().getUTCFullYear() + 1) }));
    return { expr, guard: `${expr} BETWEEN ${MIN_YEAR} AND ${new Date().getUTCFullYear() + 1}` };
  }
  return { expr };
}

function dateExpr(ds: Ds, column: string): string {
  checkColumn(ds, column, msg("data"));
  const t = typeOf(ds, column);
  return DATE.test(t) ? `CAST(${col("b", column)} AS DATE)` : `TRY_CAST(${col("b", column)} AS DATE)`;
}

function measureSql(ds: Ds, m: MeasureSpec, countExpr: string, treatments: string[], tt: T) {
  const unitLabel = (u?: string) => (u === "meses" ? "meses" : u === "anos" ? "anos" : "dias");
  const unitText = (u?: string) => (u === "meses" ? tt("meses") : u === "anos" ? tt("anos") : tt("dias"));
  let value: string;
  let guard: string | undefined;
  let name: string;
  let unit: string | undefined;
  if (m.op === "count") {
    return { sql: countExpr, name: "registros", label: tt("Registros"), unit: undefined };
  }
  if (m.op === "share") {
    return { sql: `round(100.0 * ${countExpr} / sum(${countExpr}) OVER (), 2)`, name: "percentual", label: tt("% dos registros"), unit: "%" };
  }
  if (m.duration) {
    const { from, to } = m.duration;
    const unitSql = m.duration.unit === "meses" ? "month" : m.duration.unit === "anos" ? "year" : "day";
    value = `date_diff('${unitSql}', ${dateExpr(ds, from)}, ${dateExpr(ds, to)})`;
    guard = `${value} >= 0`;
    treatments.push(tt("Prazo de {de} a {ate}: excluídos registros sem uma das datas ou com prazo negativo.", { de: from, ate: to }));
    name = `prazo_${unitLabel(m.duration.unit)}`;
    unit = unitText(m.duration.unit);
  } else if (m.age_from_year) {
    const n = numericExpr(ds, m.age_from_year, treatments, tt);
    value = `(year(current_date) - ${n.expr})`;
    guard = n.guard;
    name = "idade_anos";
    unit = tt("anos");
  } else {
    if (!m.column) throw new SpecError("A medida {op} precisa de column, duration ou age_from_year.", { op: m.op });
    if (m.op === "count_distinct") {
      checkColumn(ds, m.column, msg("medida"));
      const expr = isVirtual(m.column) ? VIRTUAL[m.column].expr : col("b", m.column);
      return { sql: `count(DISTINCT ${expr})`, name: `distintos_${alias(m.column)}`, label: tt("{coluna} distintos", { coluna: m.column }), unit: undefined };
    }
    const n = numericExpr(ds, m.column, treatments, tt);
    value = n.expr;
    guard = n.guard;
    name = alias(m.column);
    unit = ds.columns[m.column]?.unit;
  }
  const filter = guard ? ` FILTER (WHERE ${guard})` : "";
  const agg: Record<string, string> = {
    sum: `sum(${value})${filter}`,
    avg: `round(avg(${value})${filter}, 2)`,
    median: `median(${value})${filter}`,
    p90: `quantile_cont(${value}, 0.9)${filter}`,
    min: `min(${value})${filter}`,
    max: `max(${value})${filter}`,
  };
  const sql = agg[m.op];
  if (!sql) throw new SpecError("Medida desconhecida: {op}.", { op: m.op });
  const opLabel: Record<string, string> = { sum: msg("soma"), avg: msg("média"), median: msg("mediana"), p90: msg("percentil 90"), min: msg("mínimo"), max: msg("máximo") };
  return { sql, name: `${m.op}_${name}`, label: tt("{op} de {coluna}", { op: tt(opLabel[m.op]), coluna: name.replace(/_/g, " ") }), unit, nExpr: guard ? `count(*) FILTER (WHERE ${guard})` : undefined };
}

function filterSql(ds: Ds, a: string, f: FilterSpec, params: Query["params"]): string {
  checkColumn(ds, f.column, msg("filtro"));
  const expr = isVirtual(f.column) ? VIRTUAL[f.column].expr.replace(/\bb\./g, `${a}.`) : col(a, f.column);
  const t = isVirtual(f.column) ? "VARCHAR" : typeOf(ds, f.column);
  const text = `lower(CAST(${expr} AS VARCHAR))`;
  const need = (v: unknown) => {
    if (v === undefined || v === null || v === "") throw new SpecError("O filtro {op} em {coluna} precisa de value.", { op: f.op, coluna: f.column });
    return v as string | number;
  };
  switch (f.op) {
    case "eq":
      params.push(String(need(f.value)).toLowerCase());
      return `${text} = ?`;
    case "ne":
      params.push(String(need(f.value)).toLowerCase());
      return `(${expr} IS NULL OR ${text} <> ?)`;
    case "in": {
      const values = (f.values ?? []).map((v) => String(v).toLowerCase());
      if (values.length === 0 || values.length > 50) throw new SpecError("O filtro in em {coluna} precisa de 1 a 50 values.", { coluna: f.column });
      params.push(...values);
      return `${text} IN (${values.map(() => "?").join(", ")})`;
    }
    case "contains":
      params.push(`%${String(need(f.value)).toLowerCase()}%`);
      return `${text} LIKE ?`;
    case "gte":
    case "lte": {
      const op = f.op === "gte" ? ">=" : "<=";
      const v = need(f.value);
      if (NUMERIC.test(t)) {
        params.push(Number(v));
        return `${expr} ${op} ?`;
      }
      if (DATE.test(t)) {
        params.push(f.op === "gte" ? periodStart(String(v)) : periodEnd(String(v)));
        return `CAST(${expr} AS DATE) ${op} CAST(? AS DATE)`;
      }
      params.push(String(v));
      return `CAST(${expr} AS VARCHAR) ${op} ?`;
    }
    case "is_null":
      return `${expr} IS NULL`;
    case "not_null":
      return `${expr} IS NOT NULL`;
  }
}

/** Relação com os eixos comuns: uma linha por registro, com ward, célula e data do evento. */
function baseRelation(ds: Ds, a: string, params: Query["params"]): string {
  if (!ds.idColumn) return `SELECT ${a}.*, NULL::VARCHAR AS _ward, NULL::UBIGINT AS _h3, NULL::DATE AS _t FROM ${quoteIdent(ds.name)} ${a}`;
  params.push(ds.name);
  return `SELECT ${a}.*, ev._ward, ev._h3, ev._t FROM ${quoteIdent(ds.name)} ${a}
  LEFT JOIN (SELECT event_id, any_value(ward) AS _ward, any_value(h3_9) AS _h3, min(t_start) AS _t
             FROM events WHERE dataset = ? GROUP BY event_id) ev
    ON ev.event_id = CAST(${col(a, ds.idColumn)} AS VARCHAR)`;
}

function periodSql(a: string, from: string | undefined, to: string | undefined, where: string[], params: Query["params"]) {
  if (from) {
    where.push(`${a}._t >= CAST(? AS DATE)`);
    params.push(periodStart(from));
  }
  if (to) {
    where.push(`${a}._t <= CAST(? AS DATE)`);
    params.push(periodEnd(to));
  }
}

/** Coluna do conceito ponto_de_endereco no dataset. */
export function addressColumn(concepts: Pick<Concept, "name" | "columns">[], dataset: string): string | null {
  const c = concepts.find((x) => x.name === "ponto_de_endereco");
  return c?.columns.find((x) => x.dataset === dataset)?.column ?? null;
}

export function buildSpecQuery(
  spec: QuerySpec,
  ds: Ds,
  ctx: { other?: Ds; concepts: Pick<Concept, "name" | "columns">[]; lang?: Lang },
): BuiltQuery {
  const tt = translator(ctx.lang ?? "pt");
  if (spec.measures.length === 0 || spec.measures.length > 4) throw new SpecError("Informe de 1 a 4 medidas.");
  const groups = spec.group_by ?? [];
  if (groups.length > 2) throw new SpecError("Agrupe por no máximo 2 colunas.");
  if (spec.measures.some((m) => m.op === "share") && groups.length === 0) {
    throw new SpecError("share (percentual) precisa de group_by.");
  }
  const treatments: string[] = [];
  const used = new Set<string>();
  const params: Query["params"] = [];
  /** parâmetros do WHERE principal, que no SQL vêm depois dos CTEs */
  const wParams: Query["params"] = [];
  const ctes: string[] = [`base AS (${baseRelation(ds, "s", params)})`];
  const where: string[] = [];

  // Contagem por registro único: alvarás e licenças têm várias linhas por número (revisões).
  const countExpr = ds.idColumn ? `count(DISTINCT ${col("b", ds.idColumn)})` : "count(*)";
  if (ds.idColumn) treatments.push(tt("Contagem por {coluna} distinto (um registro por licença ou objeto).", { coluna: ds.idColumn }));

  // Agrupamentos
  const keys = groups.map((g) => {
    checkColumn(ds, g, msg("agrupamento"));
    used.add(g);
    if (isVirtual(g)) {
      if (!ds.idColumn) throw new SpecError("{fonte} não está nos eixos comuns: agrupe por uma coluna do dataset.", { fonte: ds.name });
      return { expr: VIRTUAL[g].expr, name: g, label: tt(VIRTUAL[g].label), role: VIRTUAL[g].role };
    }
    const t = typeOf(ds, g);
    const role: ColumnRole = DATE.test(t) ? "tempo" : "categoria";
    return { expr: DATE.test(t) ? `CAST(CAST(${col("b", g)} AS DATE) AS VARCHAR)` : col("b", g), name: alias(g), label: g, role };
  });

  // Medidas
  const measures = spec.measures.map((m) => {
    for (const c of [m.column, m.duration?.from, m.duration?.to, m.age_from_year]) if (c) used.add(c);
    return measureSql(ds, m, countExpr, treatments, tt);
  });
  const names = new Set<string>();
  for (const m of measures) {
    while (names.has(m.name)) m.name = `${m.name}_2`;
    names.add(m.name);
  }

  // Filtros e período
  for (const f of spec.filters ?? []) {
    used.add(f.column);
    where.push(filterSql(ds, "b", f, wParams));
  }
  if ((spec.from || spec.to) && !ds.idColumn) throw new SpecError("{fonte} não tem data de evento: filtre pelas colunas.", { fonte: ds.name });
  periodSql("b", spec.from, spec.to, where, wParams);

  // Cruzamento
  let healthSql: string | undefined;
  if (spec.cross) {
    const baseWhere = [...where];
    const o = ctx.other;
    if (!o || o.name !== spec.cross.dataset) throw new SpecError("Dataset de cruzamento desconhecido: {fonte}.", { fonte: spec.cross.dataset });
    if (o.name === ds.name) throw new SpecError("O cruzamento precisa de outro dataset.");
    const oParams: Query["params"] = [];
    const oWhere: string[] = [];
    for (const f of spec.cross.filters ?? []) oWhere.push(filterSql(o, "o", f, oParams));
    if ((spec.cross.from || spec.cross.to) && !o.idColumn) throw new SpecError("{fonte} não tem data de evento.", { fonte: o.name });
    periodSql("o", spec.cross.from, spec.cross.to, oWhere, oParams);
    let match: string;
    let keys2: [string, string];
    if (spec.cross.by === "endereco") {
      const a = addressColumn(ctx.concepts, ds.name);
      const b = addressColumn(ctx.concepts, o.name);
      if (!a || !b) {
        throw new SpecError("Cruzamento por endereço só entre datasets com ponto de endereço ({fonte} não tem). Use ward ou celula_h3.", { fonte: a ? o.name : ds.name });
      }
      match = `TRY_CAST(${col("o", b)} AS BIGINT) = TRY_CAST(${col("b", a)} AS BIGINT)`;
      keys2 = [`TRY_CAST(${col("b", a)} AS BIGINT)`, `TRY_CAST(${col("o", b)} AS BIGINT)`];
      treatments.push(tt("Cruzamento por ponto de endereço: {a} = {b}.", { a: `${ds.name}.${a}`, b: `${o.name}.${b}` }));
    } else {
      if (!ds.idColumn || !o.idColumn) throw new SpecError("Cruzamento por ward ou célula só entre datasets nos eixos comuns.");
      match = spec.cross.by === "ward" ? "o._ward = b._ward" : "o._h3 = b._h3";
      keys2 = spec.cross.by === "ward" ? ["b._ward", "o._ward"] : ["b._h3", "o._h3"];
      treatments.push(spec.cross.by === "ward" ? tt("Cruzamento por ward, pelo núcleo de eventos.") : tt("Cruzamento por célula H3, pelo núcleo de eventos."));
    }
    // O CTE "outro" vem antes da consulta principal: seus parâmetros entram em seguida aos da base.
    ctes.push(`outro AS (SELECT * FROM (${baseRelation(o, "o", params)}) o${oWhere.length ? ` WHERE ${oWhere.join(" AND ")}` : ""})`);
    params.push(...oParams);
    where.push(`${spec.cross.mode === "sem" ? "NOT " : ""}EXISTS (SELECT 1 FROM outro o WHERE ${match})`);
    const [aKey, oKey] = keys2;
    const oCount = o.idColumn ? `count(DISTINCT ${col("o", o.idColumn)})` : "count(*)";
    // Pares por registro: só por endereço e célula. Por ward todo registro casa com o ward inteiro
    // (a contagem seria uma junção enorme e não diria nada sobre a qualidade da chave).
    const pairsSql =
      spec.cross.by === "ward"
        ? "SELECT NULL::BIGINT AS n WHERE false"
        : `SELECT (SELECT count(*) FROM outro o WHERE ${match}) AS n FROM bf b WHERE ${aKey} IS NOT NULL`;
    // "bf": a fonte principal com filtros e período, antes de exigir (ou excluir) o par.
    healthSql = `WITH ${ctes.join(",\n")},
bf AS (SELECT * FROM base b${baseWhere.length ? ` WHERE ${baseWhere.join(" AND ")}` : ""}),
pares AS (${pairsSql})
SELECT
  (SELECT ${countExpr} FROM bf b) AS a_total,
  (SELECT ${countExpr} FROM bf b WHERE ${aKey} IS NOT NULL) AS a_localizados,
  (SELECT ${countExpr} FROM bf b WHERE EXISTS (SELECT 1 FROM outro o WHERE ${match})) AS a_com_par,
  (SELECT ${oCount} FROM outro o) AS b_total,
  (SELECT ${oCount} FROM outro o WHERE ${oKey} IS NOT NULL) AS b_localizados,
  (SELECT ${oCount} FROM outro o WHERE EXISTS (SELECT 1 FROM bf b WHERE ${match})) AS b_com_par,
  (SELECT max(n) FROM pares WHERE n > 0) AS pares_max,
  (SELECT median(n) FROM pares WHERE n > 0) AS pares_mediana`;
  }

  const select = [
    ...keys.map((k) => `${k.expr} AS ${quoteIdent(k.name)}`),
    ...measures.map((m) => `${m.sql} AS ${quoteIdent(m.name)}`),
  ];
  const hasCount = spec.measures.some((m) => m.op === "count");
  if (!hasCount) select.push(`${countExpr} AS "registros"`);
  const guarded = measures.find((m) => "nExpr" in m && m.nExpr) as { nExpr: string } | undefined;
  if (guarded) select.push(`${guarded.nExpr} AS "linhas_no_calculo"`);

  const timeKey = keys[0]?.role === "tempo";
  const limit = Math.min(Math.max(spec.limit ?? 25, 1), MAX_ROWS);
  const groupBy = keys.length ? ` GROUP BY ${keys.map((_, i) => i + 1).join(", ")}` : "";
  const main = `SELECT ${select.join(", ")}
FROM base b${where.length ? `\nWHERE ${where.join(" AND ")}` : ""}${groupBy}`;

  // Normalização: a primeira medida dividida pelo tamanho da área agrupada (normalizers).
  let rate: { name: string; label: string } | undefined;
  let sql: string;
  if (spec.normalize) {
    const area = keys.find((k) => k.role === "ward" || k.role === "celula");
    if (!area) throw new SpecError("normalize exige group_by com ward ou celula_h3.");
    const join =
      area.role === "ward"
        ? `n.unit_type = 'ward' AND n.ward = r.${quoteIdent(area.name)}`
        : `n.unit_type = 'h3_9' AND lower(hex(n.h3_9)) = r.${quoteIdent(area.name)}`;
    rate = { name: `${measures[0].name}_${spec.normalize}`, label: `${measures[0].label} ${tt(NORMALIZER_LABEL[spec.normalize])}` };
    treatments.push(
      area.role === "ward"
        ? tt("{medida} dividido(a) por {normalizador} de cada ward.", { medida: measures[0].label, normalizador: spec.normalize })
        : tt("{medida} dividido(a) por {normalizador} de cada célula.", { medida: measures[0].label, normalizador: spec.normalize }),
    );
    const order = timeKey ? "1" : `${quoteIdent(rate.name)} DESC NULLS LAST, 1`;
    sql = `WITH ${ctes.join(",\n")},
res AS (${main})
SELECT r.*, round(r.${quoteIdent(measures[0].name)} / nullif(n.${quoteIdent(spec.normalize)}, 0), 4) AS ${quoteIdent(rate.name)}
FROM res r LEFT JOIN normalizers n ON ${join}
ORDER BY ${order}
LIMIT ${limit}`;
  } else {
    const order = timeKey ? "1" : `${quoteIdent(measures[0].name)} DESC NULLS LAST${keys.length ? ", 1" : ""}`;
    sql = `WITH ${ctes.join(",\n")}
${main}
ORDER BY ${order}
LIMIT ${limit}`;
  }

  return {
    sql,
    params: [...params, ...wParams],
    columns: [
      ...keys.map((k) => ({ name: k.name, label: k.label, role: k.role })),
      ...measures.map((m) => ({ name: m.name, label: m.label, role: "medida" as const, unit: m.unit })),
      ...(hasCount ? [] : [{ name: "registros", label: tt("Registros"), role: "medida" as const }]),
      ...(guarded ? [{ name: "linhas_no_calculo", label: tt("Linhas no cálculo"), role: "medida" as const }] : []),
      ...(rate ? [{ name: rate.name, label: rate.label, role: "medida" as const, unit: tt("taxa"), normalized: true }] : []),
    ],
    treatments: [...new Set(treatments)],
    usedColumns: [...used].filter((c) => !isVirtual(c)),
    timeKey,
    ...(healthSql ? { health: { sql: healthSql } } : {}),
  };
}

export type CrossSide = { title: string; total: number; located: number; matched: number };
export type CrossHealth = { a: CrossSide; b: CrossSide; pairsMax: number | null; pairsMedian: number | null };

/** Linha da consulta de saúde -> números por lado (nulos viram 0). */
export function crossHealthFromRow(row: Record<string, unknown>, aTitle: string, bTitle: string): CrossHealth {
  const n = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? 0 : Number(v));
  const opt = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    a: { title: aTitle, total: n(row.a_total), located: n(row.a_localizados), matched: n(row.a_com_par) },
    b: { title: bTitle, total: n(row.b_total), located: n(row.b_localizados), matched: n(row.b_com_par) },
    pairsMax: opt(row.pares_max),
    pairsMedian: opt(row.pares_mediana),
  };
}
