import "server-only";

import type { InferUITools } from "ai";

import type { Catalog } from "../catalog.ts";
import type { Lang } from "../i18n/index.ts";
import { makeAnalysisPlan } from "./analysis_plan.ts";
import { makeCrossSelections, type SelecaoPronta } from "./cross_selections.ts";
import { makeDescribeCatalog } from "./describe_catalog.ts";
import { makeKpiSummary } from "./kpi_summary.ts";
import { makeQueryData } from "./query_data.ts";
import { makeRankBy } from "./rank_by.ts";
import { runQuery } from "./run_query.ts";
import { makeShowOnMap } from "./show_on_map.ts";
import { makeShowPoints } from "./show_points.ts";
import { suggestNextSteps } from "./suggest_next_steps.ts";
import { makeTrendOverTime } from "./trend_over_time.ts";
import { makeTriageVerdict } from "./triage_verdict.ts";

/**
 * Ferramentas do agente. Regra do projeto: cada ferramenta tem um componente de mesmo nome
 * em components/tools/ (registrado em components/tools/registry.tsx).
 */
export function buildTools(catalog: Catalog, lang: Lang = "pt", selecoes: SelecaoPronta[] = [], dataVersion: string | null = null) {
  return {
    describe_catalog: makeDescribeCatalog(catalog, lang),
    rank_by: makeRankBy(catalog, lang),
    trend_over_time: makeTrendOverTime(catalog, lang),
    show_on_map: makeShowOnMap(catalog, lang),
    show_points: makeShowPoints(catalog, lang),
    kpi_summary: makeKpiSummary(catalog, lang),
    query_data: makeQueryData(catalog, lang),
    run_query: runQuery,
    suggest_next_steps: suggestNextSteps,
    triage_verdict: makeTriageVerdict(catalog, lang),
    analysis_plan: makeAnalysisPlan(catalog, lang),
    cross_selections: makeCrossSelections(catalog, lang, selecoes, dataVersion),
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
export type AgentUITools = InferUITools<AgentTools>;
export const TOOL_NAMES = [
  "describe_catalog",
  "rank_by",
  "trend_over_time",
  "show_on_map",
  "show_points",
  "kpi_summary",
  "query_data",
  "run_query",
  "suggest_next_steps",
  "triage_verdict",
  "analysis_plan",
  "cross_selections",
] as const;
