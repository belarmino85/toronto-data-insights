import "server-only";

import { z } from "zod";

import type { Catalog, DatasetInfo } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { LOCALE, tr, type Lang } from "../i18n/index.ts";

/** Datas aceitas pelas ferramentas: ano, ano-mês ou dia. "to" é inclusivo. */
export const periodValue = z
  .string()
  .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "Use AAAA, AAAA-MM ou AAAA-MM-DD.");

export const normalizeSchema = z
  .enum(["none", "area_km2", "road_km", "address_points"])
  .describe(
    "Denominador para comparar áreas de tamanhos diferentes: por km², por km de via ou por ponto de endereço. Use sempre que comparar wards ou células.",
  );

export function datasetEnum(catalog: Catalog) {
  const names = catalog.facts.map((d) => d.name) as [string, ...string[]];
  return z.enum(names).describe(
    "Dataset de fatos. " +
      catalog.facts
        .map(
          (d) =>
            `${d.name}: métricas [${Object.keys(d.metrics).join(", ")}], dimensões [${Object.keys(d.dimensions).join(", ") || "nenhuma"}]` +
            (Object.keys(d.attributes).length ? `, atributos [${Object.keys(d.attributes).join(", ")}]` : ""),
        )
        .join("; "),
  );
}

/** Seleção de wards (até 25) para um mapa ou ranking só com eles. */
export function wardsSchema(catalog: Catalog) {
  return z
    .array(wardEnum(catalog))
    .min(1)
    .max(25)
    .optional()
    .describe(
      "Seleção de wards, num único resultado (um mapa só, um ranking só). Ex.: os 3 wards escolhidos numa consulta anterior. " +
        "Para um ward só, use `ward`.",
    );
}

export function wardEnum(catalog: Catalog) {
  const codes = catalog.wards.map((w) => w.ward) as [string, ...string[]];
  return z
    .enum(codes)
    .describe(
      "Ward municipal, código de 2 dígitos: " +
        catalog.wards.map((w) => `${w.ward}=${w.name}`).join(", "),
    );
}

export function wardName(catalog: Catalog, ward: string | null | undefined): string | null {
  if (!ward) return null;
  return catalog.wards.find((w) => w.ward === ward)?.name ?? null;
}

/** Ressalvas do manifesto, enviadas junto de todo resultado (o modelo deve citá-las). */
export function caveats(info: DatasetInfo, lang: Lang = "pt"): string[] {
  const out = [...info.notes];
  if (info.spatialCoverage !== null && info.spatialCoverage < 0.99) {
    const pct = (info.spatialCoverage * 100).toLocaleString(LOCALE[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    out.push(tr(lang, "{pct}% dos registros têm localização.", { pct }));
  }
  if (info.granularity === "year") out.push(tr(lang, "Datas apenas anuais: não há análise mensal."));
  return out;
}

/** Valores existentes de uma dimensão (para corrigir filtros que não casam). */
export async function dimensionValues(dataset: string, dimension: string, limit = 30) {
  const { rows } = await runReadOnlyQuery(
    `SELECT dim_value FROM signals WHERE dataset = ? AND unit_type = 'city' AND dimension = ?
     GROUP BY dim_value ORDER BY sum(value) DESC LIMIT ?`,
    { params: [dataset, dimension, limit] },
  );
  return rows.map((r) => String(r.dim_value));
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export type ToolFailure = { ok: false; error: string; hint?: string };
