import "server-only";

import type { Lang } from "../i18n/index.ts";

import { tool } from "ai";
import { z } from "zod";

import { resolveFact, type Catalog } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { rankBySql } from "../queries/builders.ts";
import {
  caveats,
  datasetEnum,
  dimensionValues,
  normalizeSchema,
  num,
  periodValue,
  wardEnum,
  wardName,
  wardsSchema,
} from "./shared.ts";

export type RankByOutput = {
  dataset: string;
  datasetTitle: string;
  metric: string;
  by: "ward" | "h3_9" | "dimension";
  dimension?: string;
  filter?: { dimension: string; value: string };
  ward?: string;
  wards?: string[];
  from?: string;
  to?: string;
  normalize: string;
  rows: { key: string; label: string; value: number; rate: number | null }[];
  caveats: string[];
};

export function makeRankBy(catalog: Catalog, lang: Lang = "pt") {
  return tool({
    description:
      "Ranking de wards, células H3 ou valores de uma dimensão por uma métrica, num período. " +
      "Contagem bruta por padrão; normalize só quando a pergunta pede densidade ou proporção. Mostra uma tabela com barras.",
    inputSchema: z.object({
      dataset: datasetEnum(catalog),
      metric: z.string().describe("Métrica do dataset (ver a descrição de dataset)."),
      by: z.enum(["ward", "h3_9", "dimension"]).describe("O que ordenar."),
      dimension: z.string().optional().describe("Obrigatória quando by = dimension."),
      filter: z
        .object({ dimension: z.string(), value: z.string() })
        .optional()
        .describe("Filtro por valor de dimensão (só com by = ward). Ex: client_group = Enbridge Gas."),
      ward: wardEnum(catalog).optional().describe("Restringe a um ward."),
      wards: wardsSchema(catalog),
      from: periodValue.optional(),
      to: periodValue.optional(),
      normalize: normalizeSchema.optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    execute: async (input): Promise<RankByOutput> => {
      const info = resolveFact(catalog, input.dataset, input.metric, input.dimension);
      if (input.filter) resolveFact(catalog, input.dataset, undefined, input.filter.dimension);
      if (info.strategy === "none" && input.by !== "dimension") {
        throw new Error(`${input.dataset} não tem localização: use by = dimension.`);
      }
      const q = rankBySql({ ...input, limit: input.limit ?? 10 });
      const { rows } = await runReadOnlyQuery(q.sql, { params: q.params });
      if (rows.length === 0 && input.filter) {
        const values = await dimensionValues(input.dataset, input.filter.dimension);
        throw new Error(
          `Nenhum resultado para ${input.filter.dimension} = "${input.filter.value}". Valores existentes: ${values.join("; ")}.`,
        );
      }
      return {
        dataset: info.name,
        datasetTitle: info.title,
        metric: input.metric,
        by: input.by,
        dimension: input.dimension,
        filter: input.filter,
        ward: input.ward,
        wards: input.wards,
        from: input.from,
        to: input.to,
        normalize: input.normalize ?? "none",
        rows: rows.map((r) => {
          const key = String(r.key);
          return {
            key,
            label: input.by === "ward" ? `${key} ${wardName(catalog, key) ?? ""}`.trim() : key,
            value: num(r.value) ?? 0,
            rate: num(r.rate),
          };
        }),
        caveats: caveats(info, lang),
      };
    },
  });
}
