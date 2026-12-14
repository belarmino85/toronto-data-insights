"use client";

import type { ReactNode } from "react";

import { m } from "@/lib/i18n";
import type { AgentUITools } from "@/lib/tools";

import { AnalysisPlan } from "./analysis_plan";
import { CrossSelections } from "./cross_selections";
import { DescribeCatalog } from "./describe_catalog";
import { KpiSummary } from "./kpi_summary";
import { QueryData } from "./query_data";
import { RankBy } from "./rank_by";
import { RunQuery } from "./run_query";
import { ShowOnMap } from "./show_on_map";
import { ShowPoints } from "./show_points";
import { SuggestNextSteps } from "./suggest_next_steps";
import { TrendOverTime } from "./trend_over_time";
import { TriageVerdict } from "./triage_verdict";

type Ctx = { onAsk: (prompt: string) => void; onDraft: (text: string) => void; onContext?: (token: string) => void };
type Renderers = { [K in keyof AgentUITools]: (output: AgentUITools[K]["output"], ctx: Ctx) => ReactNode };

/** Um componente por ferramenta, com o mesmo nome (regra 4 do AGENTS.md). */
export const TOOL_COMPONENTS: Renderers = {
  describe_catalog: (o) => <DescribeCatalog output={o} />,
  rank_by: (o) => <RankBy output={o} />,
  trend_over_time: (o) => <TrendOverTime output={o} />,
  show_on_map: (o) => <ShowOnMap output={o} />,
  show_points: (o) => <ShowPoints output={o} />,
  kpi_summary: (o) => <KpiSummary output={o} />,
  query_data: (o, ctx) => <QueryData output={o} onContext={ctx.onContext} />,
  run_query: (o) => <RunQuery output={o} />,
  suggest_next_steps: (o, ctx) => <SuggestNextSteps output={o} onAsk={ctx.onAsk} />,
  triage_verdict: (o, ctx) => <TriageVerdict output={o} onAsk={ctx.onAsk} />,
  analysis_plan: (o, ctx) => <AnalysisPlan output={o} onDraft={ctx.onDraft} />,
  cross_selections: (o) => <CrossSelections output={o} />,
};

export const TOOL_LABELS: Record<keyof AgentUITools, string> = {
  describe_catalog: m("Lendo o catálogo"),
  rank_by: m("Montando o ranking"),
  trend_over_time: m("Montando a série temporal"),
  show_on_map: m("Montando o mapa"),
  show_points: m("Marcando os pontos no mapa"),
  kpi_summary: m("Calculando o indicador"),
  query_data: m("Calculando"),
  run_query: m("Executando consulta"),
  suggest_next_steps: m("Sugerindo próximos passos"),
  triage_verdict: m("Avaliando a pergunta"),
  analysis_plan: m("Montando o plano de análise"),
  cross_selections: m("Cruzando as seleções salvas"),
};
