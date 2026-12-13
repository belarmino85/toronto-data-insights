import "server-only";

import type { Lang } from "../i18n/index.ts";

import { tool } from "ai";
import { z } from "zod";

import { resolveFact, type Catalog } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { trendSql } from "../queries/builders.ts";
import { caveats, datasetEnum, num, periodValue, wardEnum } from "./shared.ts";

export type TrendOverTimeOutput = {
  dataset: string;
  datasetTitle: string;
  metric: string;
  ward?: string;
  splitBy?: string;
  grain: string;
  points: { period: string; series: string; value: number }[];
  caveats: string[];
};

export function makeTrendOverTime(catalog: Catalog, lang: Lang = "pt") {
  return tool({
    description:
      "Série temporal de uma métrica (por mês, ou por ano nos datasets anuais), na cidade ou num ward, " +
      "opcionalmente separada pelos principais valores de uma dimensão. Mostra um gráfico de linhas.",
    inputSchema: z.object({
      dataset: datasetEnum(catalog),
      metric: z.string(),
      ward: wardEnum(catalog).optional(),
      splitBy: z.string().optional().describe("Dimensão para separar as séries."),
      topSeries: z.number().int().min(1).max(8).optional(),
      from: periodValue.optional(),
      to: periodValue.optional(),
    }),
    execute: async (input): Promise<TrendOverTimeOutput> => {
      const info = resolveFact(catalog, input.dataset, input.metric, input.splitBy);
      if (input.ward && info.strategy === "none") {
        throw new Error(`${input.dataset} não tem localização: não há série por ward.`);
      }
      const q = trendSql(input);
      const { rows } = await runReadOnlyQuery(q.sql, { params: q.params });
      return {
        dataset: info.name,
        datasetTitle: info.title,
        metric: input.metric,
        ward: input.ward,
        splitBy: input.splitBy,
        grain: String(rows[0]?.grain ?? (info.granularity === "year" ? "year" : "month")),
        points: rows.map((r) => ({
          period: String(r.period),
          series: r.series === undefined ? input.metric : String(r.series),
          value: num(r.value) ?? 0,
        })),
        caveats: caveats(info, lang),
      };
    },
  });
}
