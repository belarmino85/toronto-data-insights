import "server-only";

import type { Lang } from "../i18n/index.ts";

import { tool } from "ai";
import { z } from "zod";

import { resolveFact, type Catalog } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { MAP_MAX_CELLS, mapCellsSql } from "../queries/builders.ts";
import { caveats, datasetEnum, normalizeSchema, num, periodValue, wardEnum } from "./shared.ts";

export type ShowOnMapOutput = {
  dataset: string;
  datasetTitle: string;
  metric: string;
  ward?: string;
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
      "Mapa de calor em células H3 (cerca de 0,1 km² cada) de uma métrica num período, na cidade ou num ward. " +
      "Cada célula abre o detalhe dos registros sem passar pelo modelo.",
    inputSchema: z.object({
      dataset: datasetEnum(catalog),
      metric: z.string(),
      ward: wardEnum(catalog).optional(),
      from: periodValue.optional(),
      to: periodValue.optional(),
      normalize: normalizeSchema.optional(),
    }),
    execute: async (input): Promise<ShowOnMapOutput> => {
      const info = resolveFact(catalog, input.dataset, input.metric);
      if (info.strategy === "none") throw new Error(`${input.dataset} não tem localização.`);
      const q = mapCellsSql(input);
      const { rows } = await runReadOnlyQuery(q.sql, { params: q.params });
      return {
        dataset: info.name,
        datasetTitle: info.title,
        metric: input.metric,
        ward: input.ward,
        from: input.from,
        to: input.to,
        normalize: input.normalize ?? "none",
        cells: rows.map((r) => ({
          cell: String(r.cell),
          value: num(r.value) ?? 0,
          ward: r.ward === null ? null : String(r.ward),
        })),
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
        caveats: output.caveats,
      },
    }),
  });
}
