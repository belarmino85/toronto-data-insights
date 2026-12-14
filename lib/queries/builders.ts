/**
 * Consultas prontas sobre o núcleo (signals, normalizers, events). Funções puras: devolvem SQL
 * com marcadores `?` e a lista de valores. Nomes de tabela e coluna só entram depois de
 * conferidos contra o catálogo (resolveFact) e sempre entre aspas.
 */

export type Query = { sql: string; params: (string | number)[] };

export type Normalizer = "none" | "area_km2" | "road_km" | "address_points";

export type PeriodFilter = { from?: string; to?: string };

/** "2024", "2024-03" ou "2024-03-15" -> "AAAA-MM-DD" (início do período). */
export function periodStart(value: string): string {
  if (/^\d{4}$/.test(value)) return `${value}-01-01`;
  if (/^\d{4}-\d{2}$/.test(value)) return `${value}-01`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  throw new Error(`Data inválida: ${value} (use AAAA, AAAA-MM ou AAAA-MM-DD).`);
}

/** Fim inclusivo: "2024" -> "2024-12-31", "2024-02" -> "2024-02-29", data -> a própria data. */
export function periodEnd(value: string): string {
  if (/^\d{4}$/.test(value)) return `${value}-12-31`;
  if (/^\d{4}-\d{2}$/.test(value)) {
    const [y, m] = value.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  return periodStart(value);
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

const CELL = "lower(hex(s.h3_9))";

/**
 * Filtro por ward: um (`ward`) ou uma seleção (`wards`, ex.: os 3 wards de um ranking anterior).
 * Com os dois, vale a interseção. Códigos de 2 dígitos, validados pelo esquema da ferramenta.
 */
function wardClauses(column: string, i: { ward?: string; wards?: string[] }, where: string[], params: Query["params"]) {
  if (i.ward) {
    where.push(`${column} = ?`);
    params.push(i.ward);
  }
  const list = [...new Set(i.wards ?? [])];
  if (list.length) {
    where.push(`${column} IN (${list.map(() => "?").join(", ")})`);
    params.push(...list);
  }
}

function periodClauses(alias: string, p: PeriodFilter, where: string[], params: Query["params"]) {
  if (p.from) {
    where.push(`${alias}.period >= CAST(? AS DATE)`);
    params.push(periodStart(p.from));
  }
  if (p.to) {
    // "to" é inclusivo: "2025" vai até 2025-12-31, "2025-06" até 2025-06-30.
    where.push(`${alias}.period <= CAST(? AS DATE)`);
    params.push(periodEnd(p.to));
  }
}

export type RankByInput = PeriodFilter & {
  dataset: string;
  metric: string;
  by: "ward" | "h3_9" | "dimension";
  dimension?: string;
  filter?: { dimension: string; value: string };
  ward?: string;
  normalize?: Normalizer;
  limit?: number;
  /** seleção de wards: o ranking fica só com eles */
  wards?: string[];
};

export function rankBySql(i: RankByInput): Query {
  const params: Query["params"] = [i.dataset, i.metric];
  const where = ["s.dataset = ?", "s.metric = ?"];
  const normalize = i.normalize ?? "none";
  let key: string;
  let unit: string;
  let normJoin = "";

  if (i.by === "dimension") {
    if (!i.dimension) throw new Error("Informe a dimensão para ordenar por dimensão.");
    unit = i.ward || i.wards?.length ? "ward" : "city";
    key = "s.dim_value";
    where.push("s.dimension = ?");
    params.push(i.dimension);
    if (normalize !== "none") throw new Error("Normalização só se aplica a ward ou célula.");
  } else {
    unit = i.by;
    key = i.by === "ward" ? "s.ward" : CELL;
    if (i.filter && i.by === "h3_9") {
      throw new Error("Na célula H3 só há totais; filtre por dimensão no nível ward.");
    }
    where.push("s.dimension = ?");
    params.push(i.filter ? i.filter.dimension : "_total");
    if (i.filter) {
      where.push("s.dim_value = ?");
      params.push(i.filter.value);
    }
    normJoin =
      i.by === "ward"
        ? "LEFT JOIN normalizers n ON n.unit_type = 'ward' AND n.ward = s.ward"
        : "LEFT JOIN normalizers n ON n.unit_type = 'h3_9' AND n.h3_9 = s.h3_9";
  }
  where.push("s.unit_type = ?");
  params.push(unit);
  wardClauses(i.by === "h3_9" ? "n.ward" : "s.ward", i, where, params);
  periodClauses("s", i, where, params);

  const rate =
    normalize !== "none" ? `, sum(s.value) / nullif(max(n.${normalize}), 0) AS rate` : "";
  const order = normalize !== "none" ? "rate DESC NULLS LAST" : "value DESC";
  params.push(Math.min(Math.max(i.limit ?? 10, 1), 200));
  return {
    sql: `SELECT ${key} AS key, sum(s.value) AS value${rate}
FROM signals s ${normJoin}
WHERE ${where.join(" AND ")}
GROUP BY key ORDER BY ${order}, key LIMIT ?`,
    params,
  };
}

export type TrendInput = PeriodFilter & {
  dataset: string;
  metric: string;
  ward?: string;
  splitBy?: string;
  topSeries?: number;
};

export function trendSql(i: TrendInput): Query {
  const params: Query["params"] = [i.dataset, i.metric, i.ward ? "ward" : "city", i.splitBy ?? "_total"];
  const where = ["s.dataset = ?", "s.metric = ?", "s.unit_type = ?", "s.dimension = ?"];
  if (i.ward) {
    where.push("s.ward = ?");
    params.push(i.ward);
  }
  periodClauses("s", i, where, params);
  const base = `SELECT s.period, s.period_grain, s.dim_value, s.value FROM signals s WHERE ${where.join(" AND ")}`;
  if (!i.splitBy) {
    return {
      sql: `SELECT CAST(period AS VARCHAR) AS period, any_value(period_grain) AS grain, sum(value) AS value
FROM (${base}) b GROUP BY period ORDER BY period`,
      params,
    };
  }
  params.push(Math.min(Math.max(i.topSeries ?? 5, 1), 8));
  return {
    sql: `WITH b AS (${base}),
top AS (SELECT dim_value FROM b GROUP BY dim_value ORDER BY sum(value) DESC, dim_value LIMIT ?)
SELECT CAST(b.period AS VARCHAR) AS period, any_value(b.period_grain) AS grain, b.dim_value AS series, sum(b.value) AS value
FROM b JOIN top USING (dim_value) GROUP BY b.period, b.dim_value ORDER BY b.period, series`,
    params,
  };
}

export type TotalInput = PeriodFilter & { dataset: string; metric: string; ward?: string };

export function totalSql(i: TotalInput): Query {
  const params: Query["params"] = [i.dataset, i.metric, i.ward ? "ward" : "city"];
  const where = ["s.dataset = ?", "s.metric = ?", "s.unit_type = ?", "s.dimension = '_total'"];
  if (i.ward) {
    where.push("s.ward = ?");
    params.push(i.ward);
  }
  periodClauses("s", i, where, params);
  return {
    sql: `SELECT coalesce(sum(s.value), 0) AS value, CAST(count(DISTINCT s.period) AS INTEGER) AS periods,
       CAST(min(s.period) AS VARCHAR) AS first_period, CAST(max(s.period) AS VARCHAR) AS last_period
FROM signals s WHERE ${where.join(" AND ")}`,
    params,
  };
}

export type MapInput = PeriodFilter & {
  dataset: string;
  metric: string;
  ward?: string;
  /** seleção de wards num mapa só */
  wards?: string[];
  normalize?: Normalizer;
};

export const MAP_MAX_CELLS = 6000;

export function mapCellsSql(i: MapInput): Query {
  const params: Query["params"] = [i.dataset, i.metric];
  const where = ["s.dataset = ?", "s.metric = ?", "s.unit_type = 'h3_9'", "s.dimension = '_total'"];
  wardClauses("n.ward", i, where, params);
  periodClauses("s", i, where, params);
  const normalize = i.normalize ?? "none";
  const value =
    normalize === "none" ? "sum(s.value)" : `sum(s.value) / nullif(max(n.${normalize}), 0)`;
  params.push(MAP_MAX_CELLS);
  return {
    sql: `SELECT ${CELL} AS cell, ${value} AS value, max(n.ward) AS ward
FROM signals s LEFT JOIN normalizers n ON n.unit_type = 'h3_9' AND n.h3_9 = s.h3_9
WHERE ${where.join(" AND ")}
GROUP BY cell HAVING ${value} IS NOT NULL ORDER BY value DESC LIMIT ?`,
    params,
  };
}

export type DrilldownInput = {
  dataset: string;
  idColumn: string;
  dimensionColumns: Record<string, string>;
  line: boolean;
  cell?: string;
  ward?: string;
  from?: string;
  to?: string;
  limit?: number;
};

export function drilldownSql(i: DrilldownInput): Query {
  const params: Query["params"] = [i.dataset];
  const where = ["e.dataset = ?"];
  const cellJoin = i.line && i.cell
    ? "JOIN event_cells ec ON ec.dataset = e.dataset AND ec.event_id = e.event_id"
    : "";
  if (i.cell) {
    if (!/^[0-9a-f]{15}$/.test(i.cell)) throw new Error("Célula H3 inválida.");
    where.push(`lower(hex(${i.line ? "ec" : "e"}.h3_9)) = ?`);
    params.push(i.cell);
  }
  if (i.ward) {
    where.push("e.ward = ?");
    params.push(i.ward);
  }
  if (i.from) {
    where.push("e.t_start >= CAST(? AS DATE)");
    params.push(periodStart(i.from));
  }
  if (i.to) {
    where.push("e.t_start <= CAST(? AS DATE)");
    params.push(periodEnd(i.to));
  }
  const dims = Object.entries(i.dimensionColumns)
    .map(([name, col]) => `CAST(s.${quoteIdent(col)} AS VARCHAR) AS ${quoteIdent(name)}`)
    .join(", ");
  params.push(Math.min(Math.max(i.limit ?? 50, 1), 500));
  return {
    sql: `SELECT DISTINCT e.event_id, CAST(e.t_start AS VARCHAR) AS t_start, CAST(e.t_end AS VARCHAR) AS t_end,
       e.ward, lower(hex(e.h3_9)) AS cell, e.lat, e.lon${dims ? `, ${dims}` : ""}
FROM events e ${cellJoin}
JOIN ${quoteIdent(i.dataset)} s ON CAST(s.${quoteIdent(i.idColumn)} AS VARCHAR) = e.event_id
WHERE ${where.join(" AND ")}
ORDER BY t_start DESC NULLS LAST, e.event_id LIMIT ?`,
    params,
  };
}

export type PointsInput = {
  dataset: string;
  idColumn: string;
  /** coluna da categoria que colore os pontos */
  colorColumn?: string;
  filter?: { column: string; value: string };
  ward?: string;
  wards?: string[];
  from?: string;
  to?: string;
  limit?: number;
};

export const POINTS_MAX = 5000;

/** Um ponto por registro (lat/lon do núcleo de eventos), com a categoria e o total por categoria. */
export function pointsSql(i: PointsInput): Query {
  const params: Query["params"] = [i.dataset];
  const where = ["e.dataset = ?", "e.lat IS NOT NULL", "e.lon IS NOT NULL"];
  wardClauses("e.ward", i, where, params);
  if (i.from) {
    where.push("e.t_start >= CAST(? AS DATE)");
    params.push(periodStart(i.from));
  }
  if (i.to) {
    where.push("e.t_start <= CAST(? AS DATE)");
    params.push(periodEnd(i.to));
  }
  if (i.filter) {
    where.push(`lower(CAST(s.${quoteIdent(i.filter.column)} AS VARCHAR)) = lower(?)`);
    params.push(i.filter.value);
  }
  const category = i.colorColumn ? `coalesce(CAST(s.${quoteIdent(i.colorColumn)} AS VARCHAR), '(vazio)')` : "'registros'";
  params.push(Math.min(Math.max(i.limit ?? POINTS_MAX, 1), POINTS_MAX));
  return {
    sql: `WITH p AS (
  SELECT DISTINCT ON (e.event_id) e.event_id AS id, e.lat, e.lon, e.ward, ${category} AS category
  FROM events e JOIN ${quoteIdent(i.dataset)} s ON CAST(s.${quoteIdent(i.idColumn)} AS VARCHAR) = e.event_id
  WHERE ${where.join(" AND ")}
)
SELECT id, lat, lon, ward, category, count(*) OVER (PARTITION BY category) AS category_total, count(*) OVER () AS total
FROM p ORDER BY id LIMIT ?`,
    params,
  };
}
