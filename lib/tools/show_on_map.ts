import "server-only";

import type { Lang } from "../i18n/index.ts";

import { tool } from "ai";
import { z } from "zod";

import { resolveFact, type Catalog } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { MAP_MAX_CELLS, mapCellsSql, rankBySql } from "../queries/builders.ts";
import { caveats, datasetEnum, normalizeSchema, num, periodValue, wardEnum, wardName, wardsSchema } from "./shared.ts";

export type ShowOnMapOutput = {
  dataset: string;
  datasetTitle: string;
  metric: string;
  ward?: string;
  /** seleção de wards num mapa só */
  wards?: string[];
  /**
   * com seleção e sem normalização: total de cada ward selecionado, pelos sinais do ward (o mesmo
   * número do ranking; a soma das células difere um pouco, porque a célula na divisa vai inteira
   * para um ward)
   */
  wardTotals?: { ward: string; name: string | null; value: number }[];
  from?: string;
  to?: string;
  normalize: string;
  cells: { cell: string; value: number; ward: string | null }[];
  truncated: boolean;
  caveats: string[];
};

export function makeShowOnMap(catalog: Catalog, lang: Lang = "pt") {
  return tool({
    description:
      "Mapa de calor em células H3 (cerca de 0,1 km² cada) de uma métrica num período, na cidade, num ward ou numa seleção de wards " +
      "(`wards`: um mapa só, com o total de cada ward). Cada célula abre o detalhe dos registros sem passar pelo modelo.",
    inputSchema: z.object({
      dataset: datasetEnum(catalog),
      metric: z.string(),
      ward: wardEnum(catalog).optional(),
      wards: wardsSchema(catalog),
      from: periodValue.optional(),
      to: periodValue.optional(),
      normalize: normalizeSchema.optional(),
    }),
    execute: async (input): Promise<ShowOnMapOutput> => {
      const info = resolveFact(catalog, input.dataset, input.metric);
      if (info.strategy === "none") throw new Error(`${input.dataset} não tem localização.`);
      const q = mapCellsSql(input);
      const selected = [...new Set(input.wards ?? [])];
      const totalsQuery =
        selected.length && (input.normalize ?? "none") === "none"
          ? rankBySql({ dataset: input.dataset, metric: input.metric, by: "ward", wards: selected, from: input.from, to: input.to, limit: 25 })
          : null;
      const [{ rows }, totals] = await Promise.all([
        runReadOnlyQuery(q.sql, { params: q.params }),
        totalsQuery ? runReadOnlyQuery(totalsQuery.sql, { params: totalsQuery.params }) : Promise.resolve(null),
      ]);
      const cells = rows.map((r) => ({
        cell: String(r.cell),
        value: num(r.value) ?? 0,
        ward: r.ward === null ? null : String(r.ward),
      }));
      const byWard = new Map((totals?.rows ?? []).map((r) => [String(r.key), num(r.value) ?? 0]));
      const wardTotals = totals
        ? selected
            .map((w) => ({ ward: w, name: wardName(catalog, w), value: byWard.get(w) ?? 0 }))
            .sort((a, b) => b.value - a.value || a.ward.localeCompare(b.ward))
        : undefined;
      return {
        dataset: info.name,
        datasetTitle: info.title,
        metric: input.metric,
        ward: input.ward,
        wards: selected.length ? selected : undefined,
        wardTotals,
        from: input.from,
        to: input.to,
        normalize: input.normalize ?? "none",
        cells,
        truncated: rows.length >= MAP_MAX_CELLS,
        caveats: caveats(info, lang),
      };
    },
    // O modelo recebe um resumo; as milhares de células vão só para o componente.
    toModelOutput: ({ output }) => ({
      type: "json",
      value: {
        cells: output.cells.length,
        top: output.cells.slice(0, 10),
        total: output.cells.reduce((s, c) => s + c.value, 0),
        ...(output.wardTotals ? { wardTotals: output.wardTotals } : {}),
        caveats: output.caveats,
      },
    }),
  });
}
