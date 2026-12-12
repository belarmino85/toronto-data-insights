/**
 * SQL dos métodos analíticos: agrega `signals` por unidade e período, com a amostra da prévia.
 * Só nomes validados pelo plano entram como identificadores (de mapas fixos); valores vão como
 * parâmetros. Funções puras, testáveis sem o banco.
 */

import type { PlanInput, Sample, SpatialUnit, TimeUnit } from "./plan.ts";

const UNIT_COLUMN: Record<Exclude<SpatialUnit, "centreline">, string> = { h3_9: "h3_9", ward: "ward", city: "'cidade'" };
const NORM_COLUMN = { area_km2: "area_km2", road_km: "road_km", address_points: "address_points" } as const;

export function periodIndex(date: string, time: TimeUnit): number {
  const y = Number(date.slice(0, 4));
  return time === "year" ? y : y * 12 + Number(date.slice(5, 7)) - 1;
}

export function periodDate(index: number, time: TimeUnit): string {
  if (time === "year") return `${index}-01-01`;
  const y = Math.floor(index / 12);
  return `${y}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

export function periodLabel(index: number, time: TimeUnit): string {
  return time === "year" ? String(index) : periodDate(index, time).slice(0, 7);
}

export function lastDay(index: number, time: TimeUnit): string {
  if (time === "year") return `${index}-12-31`;
  const next = periodDate(index + 1, time);
  const d = new Date(`${next}T00:00:00Z`);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

/** Consulta de sinais de uma fonte por unidade e período, com a amostra da prévia. */
export function signalsSql(
  src: PlanInput["sources"][number],
  unit: Exclude<SpatialUnit, "centreline">,
  time: TimeUnit,
  from: string,
  to: string,
  sample: Sample | null,
): { sql: string; params: (string | number)[] } {
  const col = UNIT_COLUMN[unit];
  const pexpr = time === "year" ? "year(period)" : "year(period) * 12 + month(period) - 1";
  const filter = src.filters?.[0];
  const params: (string | number)[] = [src.dataset, src.metric, unit, filter ? filter.dimension : "_total"];
  let where = "dataset = ? AND metric = ? AND unit_type = ? AND dimension = ?";
  if (filter) {
    where += " AND dim_value = ?";
    params.push(filter.value);
  }
  where += " AND period BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)";
  params.push(from, to);
  if (unit !== "city") where += ` AND ${col} IS NOT NULL`;
  if (sample?.kind === "units" && unit !== "city") {
    where += ` AND hash(CAST(${col} AS VARCHAR) || ':' || ?) % 10 = 0`;
    params.push(String(sample.seed));
  }
  if (sample?.kind === "wards") {
    const marks = sample.wards.map(() => "?").join(", ");
    where += unit === "ward" ? ` AND ward IN (${marks})` : ` AND h3_9 IN (SELECT h3_9 FROM normalizers WHERE unit_type = 'h3_9' AND ward IN (${marks}))`;
    params.push(...sample.wards);
  }
  return {
    sql: `SELECT CAST(${col} AS VARCHAR) AS unit, ${pexpr} AS p, sum(value) AS v FROM signals WHERE ${where} GROUP BY 1, 2`,
    params,
  };
}

export function normalizerSql(unit: "h3_9" | "ward", normalize: keyof typeof NORM_COLUMN) {
  return {
    sql: `SELECT CAST(${UNIT_COLUMN[unit]} AS VARCHAR) AS unit, ${NORM_COLUMN[normalize]} AS n FROM normalizers WHERE unit_type = ? AND ${NORM_COLUMN[normalize]} > 0`,
    params: [unit] as (string | number)[],
  };
}
