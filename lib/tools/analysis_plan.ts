import "server-only";

import { tool } from "ai";
import { z } from "zod";

import { buildPlan, METHODS, type PlanResult } from "../analyst/plan.ts";
import { COMPONENTS, SHAPES } from "../analyst/presentation.ts";
import type { Lang } from "../i18n/index.ts";
import type { Catalog } from "../catalog.ts";
import { normalizeSchema, periodValue } from "./shared.ts";

export type AnalysisPlanOutput = PlanResult;

/** Esquema do plano; a rota de prévia e execução usa o mesmo para validar o que chega do cliente. */
export function planInputSchema(names: [string, ...string[]]) {
  return z.object({
    question_reframed: z.string().describe("Pergunta precisa e testável, em termos de associação, nunca de causa."),
    hypothesis: z.string().describe("Hipótese verificável, ex.: 'Cortes ocorrem em trechos recapeados nos 24 meses seguintes mais do que o esperado ao acaso'."),
    sources: z
      .array(
        z.object({
          dataset: z.enum(names),
          metric: z.string(),
          filters: z.array(z.object({ dimension: z.string(), value: z.string() })).optional(),
        }),
      )
      .min(1)
      .max(3)
      .describe("Na coocorrência e na defasagem, a primeira fonte é a que vem antes (A) e a segunda a que vem depois (B)."),
    period: z.object({ from: periodValue, to: periodValue }),
    spatial_unit: z.enum(["h3_9", "ward", "centreline", "city"]),
    time_unit: z.enum(["day", "month", "year"]),
    method: z
      .enum(METHODS)
      .describe(
        "co_occurrence: B acontece no mesmo lugar e logo depois de A (janela em window.months) mais do que o acaso, ex.: cortes em vias recém-recapeadas; lead_lag: a série mensal de A antecede a de B em k meses, nas mesmas unidades (só com dados mensais); correlate: duas métricas andam juntas entre unidades no período todo; anomalies: o que fugiu do padrão; descriptive: só contagens.",
      ),
    normalize: normalizeSchema,
    window: z
      .object({ distance_m: z.number().int().min(0).max(2000).optional(), months: z.number().int().min(0).max(60).optional() })
      .optional()
      .describe("Janela de coocorrência ou de defasagem."),
    presentation: z.object({
      shape: z.enum(SHAPES),
      proposed: z.enum(COMPONENTS).optional(),
      items: z.number().int().optional(),
      parts: z.number().int().optional(),
      sums_to_100: z.boolean().optional(),
      points: z.number().int().optional(),
    }),
    risks: z.array(z.string()).max(6).optional().describe("Riscos além dos da triagem e das fontes."),
  });
}

export function makeAnalysisPlan(catalog: Catalog, lang: Lang = "pt") {
  const names = catalog.facts.map((d) => d.name) as [string, ...string[]];
  return tool({
    description:
      "Plano de análise do Analista, para perguntas que a triagem classificou como estudo. " +
      "Regras validam fontes, unidade e método, aplicam a normalização obrigatória, escolhem a forma de " +
      "apresentação e estimam o custo. Mostra o plano ao usuário; nada é executado antes da aprovação.",
    inputSchema: planInputSchema(names),
    execute: async (input): Promise<AnalysisPlanOutput> => buildPlan(catalog, input, lang),
    toModelOutput: ({ output }) => ({
      type: "json",
      value: {
        status: output.status,
        method: output.method,
        normalize: output.normalize,
        presentation: output.presentation.component,
        corrections: output.corrections,
        cost: output.cost,
        sample: output.sample.strategy,
        next: "O plano está na tela, com o botão Gerar prévia. Em no máximo duas frases, destaque as correções e o principal risco, e diga que a prévia roda numa amostra e a execução completa só depois da aprovação.",
      },
    }),
  });
}
