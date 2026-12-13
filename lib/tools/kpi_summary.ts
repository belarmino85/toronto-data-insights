import "server-only";

import type { Lang } from "../i18n/index.ts";

import { tool } from "ai";
import { z } from "zod";

import { resolveFact, type Catalog } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { periodEnd, periodStart, rankBySql, totalSql } from "../queries/builders.ts";
import { caveats, datasetEnum, num, periodValue, wardEnum, wardName } from "./shared.ts";

export type KpiSummaryOutput = {
  dataset: string;
  datasetTitle: string;
  metric: string;
  ward?: string;
  from: string;
  to: string;
  value: number;
  previous: { from: string; to: string; value: number } | null;
  changePct: number | null;
  topWard: { ward: string; name: string | null; value: number } | null;
  caveats: string[];
};

export function shiftYears(date: string, years: number): string {
  const [y, rest] = [Number(date.slice(0, 4)), date.slice(4)];
  const shifted = `${y + years}${rest}`;
  // Fim de mês continua fim de mês (28/02/2025 -> 29/02/2024 e vice-versa).
  return date === periodEnd(date.slice(0, 7)) ? periodEnd(shifted.slice(0, 7)) : shifted;
}

export function makeKpiSummary(catalog: Catalog, lang: Lang = "pt") {
  return tool({
    description:
      "Número-resumo de uma métrica num período (cidade ou ward), com comparação ao mesmo período " +
      "do ano anterior e o ward com o maior valor. Mostra cartões de indicador.",
    inputSchema: z.object({
      dataset: datasetEnum(catalog),
      metric: z.string(),
      ward: wardEnum(catalog).optional(),
      from: periodValue.describe("Início do período."),
      to: periodValue.describe("Fim do período (inclusivo)."),
    }),
    execute: async (input): Promise<KpiSummaryOutput> => {
      const info = resolveFact(catalog, input.dataset, input.metric);
      const from = periodStart(input.from);
      const to = periodEnd(input.to);
      const current = totalSql({ ...input, from, to });
      const prevRange = { from: shiftYears(from, -1), to: shiftYears(to, -1) };
      const previous = totalSql({ ...input, ...prevRange });
      const [cur, prev] = await Promise.all([
        runReadOnlyQuery(current.sql, { params: current.params }),
        runReadOnlyQuery(previous.sql, { params: previous.params }),
      ]);
      const value = num(cur.rows[0]?.value) ?? 0;
      const prevValue = num(prev.rows[0]?.value);
      const hasPrev = prevValue !== null && (num(prev.rows[0]?.periods) ?? 0) > 0;

      let topWard: KpiSummaryOutput["topWard"] = null;
      if (!input.ward && info.strategy !== "none") {
        const q = rankBySql({ dataset: input.dataset, metric: input.metric, by: "ward", from, to, limit: 1 });
        const top = await runReadOnlyQuery(q.sql, { params: q.params });
        if (top.rows[0]) {
          const ward = String(top.rows[0].key);
          topWard = { ward, name: wardName(catalog, ward), value: num(top.rows[0].value) ?? 0 };
        }
      }
      return {
        dataset: info.name,
        datasetTitle: info.title,
        metric: input.metric,
        ward: input.ward,
        from,
        to,
        value,
        previous: hasPrev ? { ...prevRange, value: prevValue } : null,
        changePct: hasPrev && prevValue ? ((value - prevValue) / prevValue) * 100 : null,
        topWard,
        caveats: caveats(info, lang),
      };
    },
  });
}
