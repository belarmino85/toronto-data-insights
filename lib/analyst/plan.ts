/**
 * Plano de análise (PRD seção 8.3): valida a proposta do modelo contra o catálogo, aplica a
 * normalização obrigatória e as regras de apresentação, estima o custo e define a prévia.
 * Funções puras sobre o catálogo.
 */

import type { Catalog, DatasetInfo } from "../catalog.ts";
import { periodEnd, periodStart, type Normalizer } from "../queries/builders.ts";
import { choosePresentation, type PresentationDecision, type PresentationProposal, type Shape } from "./presentation.ts";

export const METHODS = ["co_occurrence", "lead_lag", "correlate", "anomalies", "descriptive"] as const;
export type Method = (typeof METHODS)[number];

export const METHOD_LABEL: Record<Method, string> = {
  co_occurrence: "Coocorrência no espaço e no tempo, contra o esperado ao acaso (permutação temporal)",
  lead_lag: "Correlação cruzada por defasagem de 0 a N meses, por unidade espacial",
  correlate: "Correlação de Spearman entre métricas normalizadas, com permutação",
  anomalies: "Desvio contra a média de 12 meses e o mesmo mês do ano anterior",
  descriptive: "Descrição: contagens e taxas, sem teste estatístico",
};

/** Forma de apresentação natural de cada método. */
export const METHOD_SHAPE: Record<Method, Shape> = {
  co_occurrence: "effect",
  lead_lag: "lag",
  correlate: "two_measures",
  anomalies: "trend",
  descriptive: "ranking",
};

export type SpatialUnit = "h3_9" | "ward" | "centreline" | "city";
export type TimeUnit = "day" | "month" | "year";

export type PlanInput = {
  question_reframed: string;
  hypothesis: string;
  sources: { dataset: string; metric: string; filters?: { dimension: string; value: string }[] }[];
  period: { from: string; to: string };
  spatial_unit: SpatialUnit;
  time_unit: TimeUnit;
  method: Method;
  normalize: Normalizer;
  window?: { distance_m?: number; months?: number };
  presentation: Omit<PresentationProposal, "normalized">;
  risks?: string[];
};

export type PlanResult = {
  questionReframed: string;
  hypothesis: string;
  sources: { dataset: string; title: string; metric: string; filters: { dimension: string; value: string }[] }[];
  period: { from: string; to: string };
  unit: string;
  method: Method;
  methodLabel: string;
  window: { distance_m?: number; months?: number } | null;
  normalize: Normalizer;
  normalizeLabel: string;
  presentation: PresentationDecision;
  cost: {
    rowsFull: number;
    rowsPreview: number;
    dbSecondsFull: number;
    llmCallsPreview: number;
    llmCallsFull: number;
    withinBudget: boolean;
  };
  sample: { strategy: string; detail: string };
  risks: string[];
  corrections: string[];
  status: "aguardando_previa";
};

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

export const NORMALIZE_LABEL: Record<Normalizer, string> = {
  none: "Sem normalização",
  area_km2: "Por km²",
  road_km: "Por km de via",
  address_points: "Por ponto de endereço",
};

const UNIT_LABEL: Record<SpatialUnit, string> = {
  h3_9: "célula H3 res. 9",
  ward: "ward",
  centreline: "trecho de via (centreline_id)",
  city: "cidade inteira",
};
const TIME_LABEL: Record<TimeUnit, string> = { day: "dia", month: "mês", year: "ano" };
const GRAIN_ORDER: Record<TimeUnit, number> = { day: 0, month: 1, year: 2 };

/** Orçamento do estudo completo (PRD seção 8.9). */
export const BUDGET = { dbSecondsPerQuery: 20, llmCallsPreview: 4, llmCallsFull: 10 };
/** Linhas por segundo assumidas para o DuckDB na Vercel (medido: agregações de 1M de sinais em ~0,1 s). */
const ROWS_PER_SECOND = 2_000_000;
const METHOD_FACTOR: Record<Method, number> = {
  descriptive: 1,
  anomalies: 2,
  correlate: 200, // permutações
  lead_lag: 24, // defasagens
  co_occurrence: 400, // pares × permutações
};

function months(from: string, to: string): number {
  const a = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7) || "1");
  const b = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7) || "12");
  return Math.max(b - a + 1, 1);
}

function fractionInPeriod(d: DatasetInfo, from: string, to: string): number {
  if (!d.tMin || !d.tMax) return 1;
  const total = months(d.tMin, d.tMax);
  const lo = from > d.tMin ? from : d.tMin;
  const hi = to < d.tMax ? to : d.tMax;
  if (hi < lo) return 0;
  return Math.min(months(lo, hi) / total, 1);
}

function sampleFor(method: Method, spatial: SpatialUnit, sizes: number[]): { strategy: string; detail: string; fraction: number } {
  const [small, large] = [Math.min(...sizes), Math.max(...sizes)];
  if (sizes.length >= 2 && small > 0 && large / small >= 20) {
    return {
      strategy: "Fonte pequena inteira × amostra da grande",
      detail: "A fonte menor entra completa; da maior, 10% dos eventos com semente fixa.",
      fraction: 0.1,
    };
  }
  if (method === "anomalies" || method === "lead_lag") {
    return { strategy: "Temporal", detail: "Últimos 6 meses do período.", fraction: 0.2 };
  }
  if (method === "correlate" || method === "co_occurrence") {
    return { strategy: "Estatística", detail: "Amostra aleatória de 10% dos eventos, semente fixa (reprodutível).", fraction: 0.1 };
  }
  if (spatial !== "city") {
    return { strategy: "Espacial", detail: "Três wards: uma central (10), uma intermediária (12) e uma periférica (23).", fraction: 3 / 25 };
  }
  return { strategy: "Temporal", detail: "Últimos 6 meses do período.", fraction: 0.2 };
}

export function buildPlan(catalog: Catalog, input: PlanInput): PlanResult {
  const corrections: string[] = [];
  const risks: string[] = [];
  if (input.sources.length === 0) throw new PlanError("O plano precisa de pelo menos uma fonte.");
  const period = { from: periodStart(input.period.from), to: periodEnd(input.period.to) };
  if (period.from > period.to) throw new PlanError("Período invertido: from depois de to.");

  const infos = input.sources.map((s) => {
    const info = catalog.facts.find((d) => d.name === s.dataset);
    if (!info) throw new PlanError(`Dataset desconhecido: ${s.dataset}.`);
    if (!(s.metric in info.metrics)) {
      throw new PlanError(`A métrica ${s.metric} não existe em ${s.dataset}. Disponíveis: ${Object.keys(info.metrics).join(", ")}.`);
    }
    for (const f of s.filters ?? []) {
      if (!(f.dimension in info.dimensions)) {
        throw new PlanError(`A dimensão ${f.dimension} não existe em ${s.dataset}. Disponíveis: ${Object.keys(info.dimensions).join(", ") || "nenhuma"}.`);
      }
    }
    return info;
  });

  // Unidade espacial e de tempo possíveis para as fontes
  if (input.spatial_unit !== "city") {
    const noGeo = infos.filter((d) => d.strategy === "none");
    if (noGeo.length) throw new PlanError(`${noGeo.map((d) => d.name).join(", ")} não tem localização: use spatial_unit = city.`);
  }
  if (input.spatial_unit === "centreline" && !infos.every((d) => d.strategy === "line" || d.strategy === "geo_id_lookup")) {
    throw new PlanError("Unidade por trecho de via exige fontes ligadas a trechos (linhas ou endereços).");
  }
  const coarse = infos.filter((d) => GRAIN_ORDER[d.granularity] > GRAIN_ORDER[input.time_unit]);
  if (coarse.length) {
    throw new PlanError(`${coarse.map((d) => d.name).join(", ")} só tem data por ${coarse[0].granularity === "year" ? "ano" : "mês"}: use time_unit = ${coarse[0].granularity}.`);
  }
  for (const d of infos) {
    if (fractionInPeriod(d, period.from, period.to) === 0) {
      throw new PlanError(`${d.name} não tem dados entre ${input.period.from} e ${input.period.to} (cobre ${d.tMin} a ${d.tMax}).`);
    }
  }

  // Normalização obrigatória ao comparar áreas
  let normalize = input.normalize;
  const comparesAreas = input.spatial_unit === "h3_9" || input.spatial_unit === "ward";
  if (comparesAreas && normalize === "none") {
    normalize = infos.some((d) => d.strategy === "line" || d.name === "utility_cut_permits") ? "road_km" : "area_km2";
    corrections.push(`Unidades de tamanhos diferentes: normalização aplicada (${NORMALIZE_LABEL[normalize].toLowerCase()}).`);
  }

  // Método coerente com o número de fontes
  if ((input.method === "co_occurrence" || input.method === "lead_lag" || input.method === "correlate") && infos.length < 2) {
    throw new PlanError(`${input.method} cruza duas fontes; com uma só, use anomalies ou descriptive.`);
  }
  if (input.method === "co_occurrence" && input.spatial_unit === "city") {
    throw new PlanError("Coocorrência precisa de unidade espacial (h3_9, ward ou centreline).");
  }

  // Apresentação pelas regras
  const expected = METHOD_SHAPE[input.method];
  const proposal = { ...input.presentation, normalized: normalize !== "none" };
  if (input.method !== "descriptive" && proposal.shape !== expected) {
    corrections.push(`O método ${input.method} se apresenta como "${expected}", não "${proposal.shape}".`);
    proposal.shape = expected;
  }
  const presentation = choosePresentation(proposal);
  corrections.push(...presentation.corrections);

  // Custo
  const rows = infos.map((d) => Math.round((d.events ?? d.rowCount) * fractionInPeriod(d, period.from, period.to)));
  const rowsFull = rows.reduce((a, b) => a + b, 0);
  const sample = sampleFor(input.method, input.spatial_unit, rows);
  const rowsPreview = Math.round(rowsFull * sample.fraction);
  const dbSecondsFull = Math.max(0.1, Math.round(((rowsFull * METHOD_FACTOR[input.method]) / ROWS_PER_SECOND) * 10) / 10);
  const withinBudget = dbSecondsFull <= BUDGET.dbSecondsPerQuery;
  if (!withinBudget) {
    risks.push(`Execução estimada em ${dbSecondsFull} s, acima do limite de ${BUDGET.dbSecondsPerQuery} s por consulta: reduzir o período ou a área.`);
  }

  // Riscos: do plano, das fontes e das amostras
  for (const d of infos) {
    for (const note of d.notes) risks.push(`${d.title}: ${note}`);
    if (d.spatialCoverage !== null && d.spatialCoverage < 0.95 && input.spatial_unit !== "city") {
      risks.push(`${d.title}: só ${(d.spatialCoverage * 100).toFixed(1).replace(".", ",")}% dos registros têm localização.`);
    }
  }
  for (const r of input.risks ?? []) if (r.trim()) risks.push(r.trim());

  return {
    questionReframed: input.question_reframed,
    hypothesis: input.hypothesis,
    sources: input.sources.map((s, i) => ({ dataset: s.dataset, title: infos[i].title, metric: s.metric, filters: s.filters ?? [] })),
    period,
    unit: `${UNIT_LABEL[input.spatial_unit]} × ${TIME_LABEL[input.time_unit]}`,
    method: input.method,
    methodLabel: METHOD_LABEL[input.method],
    window: input.window ?? null,
    normalize,
    normalizeLabel: NORMALIZE_LABEL[normalize],
    presentation,
    cost: {
      rowsFull,
      rowsPreview,
      dbSecondsFull,
      llmCallsPreview: BUDGET.llmCallsPreview,
      llmCallsFull: BUDGET.llmCallsFull,
      withinBudget,
    },
    sample: { strategy: sample.strategy, detail: sample.detail },
    risks: [...new Set(risks)],
    corrections,
    status: "aguardando_previa",
  };
}
