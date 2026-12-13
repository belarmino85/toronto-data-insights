/**
 * Plano de análise (PRD seção 8.3): valida a proposta do modelo contra o catálogo, aplica a
 * normalização obrigatória e as regras de apresentação, estima o custo e define a prévia.
 * Funções puras sobre o catálogo.
 */

import type { Catalog, DatasetInfo } from "../catalog.ts";
import { I18nError, LOCALE, m, translator, type Lang, type T, type Vars } from "../i18n/index.ts";
import { periodEnd, periodStart, type Normalizer } from "../queries/builders.ts";
import { choosePresentation, type PresentationDecision, type PresentationProposal, type Shape } from "./presentation.ts";

export const METHODS = ["co_occurrence", "lead_lag", "correlate", "anomalies", "descriptive"] as const;
export type Method = (typeof METHODS)[number];

export const METHOD_LABEL: Record<Method, string> = {
  co_occurrence: m("Coocorrência no espaço e no tempo, contra o esperado ao acaso (permutação temporal)"),
  lead_lag: m("Correlação cruzada por defasagem de 0 a N meses, por unidade espacial"),
  correlate: m("Correlação de Spearman entre métricas normalizadas, com permutação"),
  anomalies: m("Desvio contra a média de 12 meses e o mesmo mês do ano anterior"),
  descriptive: m("Descrição: contagens e taxas, sem teste estatístico"),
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
  sample: Sample;
  risks: string[];
  corrections: string[];
  status: "aguardando_previa";
  /** Plano depois das correções: é o que a prévia e a execução recebem e o servidor revalida. */
  spec: PlanInput;
};

/**
 * Amostra da prévia (PRD seção 8.4). Os métodos leem sinais agregados, não eventos: a amostra
 * "aleatória de 10%" sorteia unidades espaciais (as duas fontes nas mesmas unidades, para os
 * pares continuarem visíveis), com semente fixa.
 */
export type Sample =
  | { kind: "units"; strategy: string; detail: string; fraction: number; seed: number }
  | { kind: "wards"; strategy: string; detail: string; fraction: number; wards: string[] }
  | { kind: "recent"; strategy: string; detail: string; fraction: number; periods: number };

export const SAMPLE_SEED = 42;
export const PREVIEW_WARDS = ["10", "23"];

export class PlanError extends I18nError {
  constructor(key: string, vars?: Vars) {
    super(key, vars);
    this.name = "PlanError";
  }
}

export const NORMALIZE_LABEL: Record<Normalizer, string> = {
  none: m("Sem normalização"),
  area_km2: m("Por km²"),
  road_km: m("Por km de via"),
  address_points: m("Por ponto de endereço"),
};

const UNIT_LABEL: Record<SpatialUnit, string> = {
  h3_9: m("célula H3 res. 9"),
  ward: m("ward"),
  centreline: m("trecho de via (centreline_id)"),
  city: m("cidade inteira"),
};
const TIME_LABEL: Record<TimeUnit, string> = { day: m("dia"), month: m("mês"), year: m("ano") };
const GRAIN_ORDER: Record<TimeUnit, number> = { day: 0, month: 1, year: 2 };

/** Orçamento do estudo completo (PRD seção 8.9). */
export const BUDGET = { dbSecondsPerQuery: 20, dbSecondsPreview: 5, llmCallsPreview: 4, llmCallsFull: 10 };
/** Linhas por segundo assumidas para o DuckDB na Vercel (medido: agregações de 1M de sinais em ~0,1 s). */
const ROWS_PER_SECOND = 2_000_000;
// O SQL só agrega sinais; as permutações rodam sobre os agregados. Calibrado em 12/12/2026 em
// produção: execuções completas entre 0,2 e 1,2 s.
const METHOD_FACTOR: Record<Method, number> = {
  descriptive: 1,
  anomalies: 2,
  correlate: 10,
  lead_lag: 10,
  co_occurrence: 20,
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

const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

/** Início da próxima unidade de tempo inteira, se `date` não for o início de uma. */
function ceilStart(date: string, unit: "month" | "year"): string {
  const [y, m, d] = date.split("-").map(Number);
  if (unit === "year") return m === 1 && d === 1 ? date : ymd(y + 1, 1, 1);
  return d === 1 ? date : ymd(y, m + 1, 1);
}

/** Fim da unidade de tempo inteira anterior, se `date` não for o fim de uma. */
function floorEnd(date: string, unit: "month" | "year"): string {
  const [y, m] = date.split("-").map(Number);
  if (unit === "year") return date.slice(5) === "12-31" ? date : ymd(y - 1, 12, 31);
  const end = ymd(y, m + 1, 0);
  return date === end ? date : ymd(y, m, 0);
}

/**
 * Interseção do período pedido com a cobertura de cada fonte datada; null se não houver.
 * Uma borda que veio da cobertura de uma fonte (dados até o dia 14, por exemplo) recua para a
 * unidade de tempo inteira, porque o último mês parcial pareceria uma queda; se isso esvaziar o
 * período, fica a borda parcial.
 */
export function commonPeriod(infos: DatasetInfo[], period: { from: string; to: string }, unit: "month" | "year"): { from: string; to: string } | null {
  let from = period.from;
  let to = period.to;
  for (const d of infos) {
    if (d.tMin && d.tMin > from) from = d.tMin;
    if (d.tMax && d.tMax < to) to = d.tMax;
  }
  if (from > to) return null;
  const snappedFrom = from === period.from ? from : ceilStart(from, unit);
  const snappedTo = to === period.to ? to : floorEnd(to, unit);
  return snappedFrom <= snappedTo ? { from: snappedFrom, to: snappedTo } : { from, to };
}

function sampleFor(method: Method, spatial: SpatialUnit, time: TimeUnit, t: T): Sample {
  if (method === "co_occurrence" || (method === "correlate" && spatial === "h3_9")) {
    return {
      kind: "units",
      strategy: t("Estatística"),
      detail: t("10% das unidades espaciais, sorteadas com semente fixa (reprodutível); as duas fontes nas mesmas unidades."),
      fraction: 0.1,
      seed: SAMPLE_SEED,
    };
  }
  if (method === "anomalies" || method === "correlate" || spatial === "city") {
    const periods = time === "year" ? 1 : 6;
    return {
      kind: "recent",
      strategy: t("Temporal"),
      detail: time === "year" ? t("Último ano do período.") : t("Últimos 6 meses do período."),
      fraction: 0.2,
      periods,
    };
  }
  return {
    kind: "wards",
    strategy: t("Espacial"),
    detail: t("Duas wards: uma central ({a}) e uma periférica ({b}).", { a: PREVIEW_WARDS[0], b: PREVIEW_WARDS[1] }),
    fraction: PREVIEW_WARDS.length / 25,
    wards: PREVIEW_WARDS,
  };
}

/** Janela padrão em meses: coocorrência 12, defasagem máxima 6. */
export function windowMonths(method: Method, window?: { months?: number }): number {
  return window?.months ?? (method === "lead_lag" ? 6 : 12);
}

export function buildPlan(catalog: Catalog, input: PlanInput, lang: Lang = "pt"): PlanResult {
  const t = translator(lang);
  const corrections: string[] = [];
  const risks: string[] = [];
  if (input.sources.length === 0) throw new PlanError("O plano precisa de pelo menos uma fonte.");
  let period = { from: periodStart(input.period.from), to: periodEnd(input.period.to) };
  if (period.from > period.to) throw new PlanError("Período invertido: from depois de to.");

  const infos = input.sources.map((s) => {
    const info = catalog.facts.find((d) => d.name === s.dataset);
    if (!info) throw new PlanError("Dataset desconhecido: {fonte}.", { fonte: s.dataset });
    if (!(s.metric in info.metrics)) {
      throw new PlanError("A métrica {metrica} não existe em {fonte}. Disponíveis: {lista}.", { metrica: s.metric, fonte: s.dataset, lista: Object.keys(info.metrics).join(", ") });
    }
    for (const f of s.filters ?? []) {
      if (!(f.dimension in info.dimensions)) {
        throw new PlanError("A dimensão {dimensao} não existe em {fonte}. Disponíveis: {lista}.", { dimensao: f.dimension, fonte: s.dataset, lista: Object.keys(info.dimensions).join(", ") || "-" });
      }
    }
    return info;
  });

  // Unidade espacial e de tempo possíveis para as fontes
  let spatialUnit = input.spatial_unit;
  if (spatialUnit === "centreline") {
    spatialUnit = "h3_9";
    corrections.push(t("Análise por trecho de via ainda não existe nos sinais: unidade trocada para célula H3 res. 9."));
  }
  for (const s of input.sources) {
    if ((s.filters ?? []).length > 1) throw new PlanError("Use no máximo um filtro por fonte ({fonte}).", { fonte: s.dataset });
  }
  const hasFilters = input.sources.some((s) => (s.filters ?? []).length > 0);
  if (input.method === "co_occurrence" && spatialUnit === "ward") {
    if (!hasFilters) {
      spatialUnit = "h3_9";
      corrections.push(t("Coocorrência compara o mesmo lugar: ward é grande demais, unidade trocada para célula H3 res. 9."));
    } else {
      risks.push(t("Com filtro por dimensão a coocorrência fica por ward, grande demais para \"mesmo lugar\": a razão tende a 1."));
    }
  }
  if (spatialUnit === "h3_9" && hasFilters) {
    spatialUnit = "ward";
    corrections.push(t("Na célula H3 só há totais: com filtro por dimensão, a unidade passa a ser ward."));
  }
  if (spatialUnit !== "city") {
    const noGeo = infos.filter((d) => d.strategy === "none");
    if (noGeo.length) throw new PlanError("{fontes} não tem localização: use spatial_unit = city.", { fontes: noGeo.map((d) => d.name).join(", ") });
  }
  // Retrato (só a data mais recente de cada registro): a contagem por período mostra quando cada
  // registro foi visto pela última vez, não uma série. Fica fora dos métodos temporais.
  const temporal = input.method === "co_occurrence" || input.method === "lead_lag" || input.method === "anomalies";
  const snapshots = infos.filter((d) => d.timeKind === "snapshot");
  if (temporal && snapshots.length) {
    throw new PlanError("{fontes} é um retrato (só a data mais recente de cada registro): não forma série para coocorrência, defasagem ou anomalias. Use descrição ou correlação entre áreas.", {
      fontes: snapshots.map((d) => d.name).join(", "),
    });
  }
  // Fonte Study cujos testes de conteúdo acharam datas suspeitas (P2-04): fora dos métodos temporais.
  const badDates = infos.filter((d) => d.temporalOk === false);
  if (temporal && badDates.length) {
    throw new PlanError("{fontes} tem datas suspeitas nos testes de conteúdo (anteriores a 1990 ou no futuro distante): fica fora de coocorrência, defasagem e anomalias. Use descrição ou correlação entre áreas.", {
      fontes: badDates.map((d) => d.name).join(", "),
    });
  }
  const coarse = infos.filter((d) => GRAIN_ORDER[d.granularity] > GRAIN_ORDER[input.time_unit]);
  if (coarse.length) {
    const yearly = coarse[0].granularity === "year";
    const vars = { fontes: coarse.map((d) => d.name).join(", "), unidade: coarse[0].granularity };
    throw yearly
      ? new PlanError("{fontes} só tem data por ano: use time_unit = {unidade}.", vars)
      : new PlanError("{fontes} só tem data por mês: use time_unit = {unidade}.", vars);
  }
  for (const d of infos) {
    if (fractionInPeriod(d, period.from, period.to) === 0) {
      throw new PlanError("{fonte} não tem dados entre {de} e {ate} (cobre {min} a {max}).", { fonte: d.name, de: input.period.from, ate: input.period.to, min: d.tMin ?? "-", max: d.tMax ?? "-" });
    }
  }

  // Período comum: só o trecho em que todas as fontes datadas têm dados. Fora dele, a fonte sem
  // dados entra como zero (meses ainda não publicados, série que começa depois) e cria uma queda
  // ou um pico que não existe. A borda recortada fica na unidade de tempo inteira mais próxima.
  const common = commonPeriod(infos, period, input.time_unit === "year" ? "year" : "month");
  if (!common) {
    throw new PlanError("As fontes não têm período em comum entre {de} e {ate}.", { de: input.period.from, ate: input.period.to });
  }
  if (common.from !== period.from || common.to !== period.to) {
    corrections.push(t("Período recortado para {de} a {ate}, o trecho em que todas as fontes têm dados.", { de: common.from, ate: common.to }));
    period = common;
  }

  // Normalização obrigatória ao comparar áreas entre si. Coocorrência, defasagem e anomalias
  // comparam cada unidade com ela mesma ou com o esperado para ela: o denominador não entra.
  let normalize = input.normalize;
  const selfReferenced = input.method === "co_occurrence" || input.method === "lead_lag" || input.method === "anomalies";
  const comparesAreas = (spatialUnit === "h3_9" || spatialUnit === "ward") && !selfReferenced;
  if (selfReferenced && normalize !== "none") {
    normalize = "none";
    corrections.push(t("Normalização não se aplica a este método: cada unidade é comparada com ela mesma ou com o esperado para ela."));
  }
  if (comparesAreas && normalize === "none") {
    // O manifesto diz o denominador natural de cada fonte (normalize_by); sem ele, km de via para
    // fontes em linha e km² para as demais.
    const declared = infos.map((d) => d.normalizeBy).filter((n): n is NonNullable<typeof n> => Boolean(n));
    normalize = declared.includes("road_km") ? "road_km" : declared[0] ?? (infos.some((d) => d.strategy === "line") ? "road_km" : "area_km2");
    corrections.push(t("Unidades de tamanhos diferentes: normalização aplicada ({normalizacao}).", { normalizacao: t(NORMALIZE_LABEL[normalize]).toLowerCase() }));
  }

  // Método coerente com o número de fontes
  if ((input.method === "co_occurrence" || input.method === "lead_lag" || input.method === "correlate") && infos.length < 2) {
    throw new PlanError("{metodo} cruza duas fontes; com uma só, use anomalies ou descriptive.", { metodo: input.method });
  }
  if (input.method === "co_occurrence" && spatialUnit === "city") {
    throw new PlanError("Coocorrência precisa de unidade espacial (h3_9 ou ward).");
  }
  if (input.method === "lead_lag" && input.time_unit === "year") {
    throw new PlanError(
      "Defasagem precisa de série mensal; com dados anuais há poucos pontos. Para \"B acontece no mesmo lugar depois de A\", use method = co_occurrence com window.months.",
    );
  }
  if (input.method === "anomalies" && input.time_unit !== "month") {
    throw new PlanError("Anomalias comparam com os 12 meses anteriores: use time_unit = month e fontes com data mensal.");
  }
  const timeUnit: TimeUnit = input.time_unit === "day" ? "month" : input.time_unit;
  if (input.time_unit === "day") corrections.push(t("Os métodos trabalham por mês: unidade de tempo trocada de dia para mês."));
  const window = input.method === "co_occurrence" || input.method === "lead_lag" ? { months: windowMonths(input.method, input.window) } : null;
  if (input.window?.distance_m !== undefined && input.method === "co_occurrence") {
    corrections.push(
      spatialUnit === "h3_9"
        ? t("A distância de {m} m é aproximada pela própria unidade espacial (mesma célula, cerca de 170 m de aresta).", { m: input.window.distance_m })
        : t("A distância de {m} m é aproximada pela própria unidade espacial (mesmo ward).", { m: input.window.distance_m }),
    );
  }
  if (window && timeUnit === "year" && window.months % 12 !== 0) {
    window.months = Math.max(12, Math.round(window.months / 12) * 12);
    corrections.push(t("Com dados anuais, a janela é arredondada para {n} ano(s).", { n: window.months / 12 }));
  }

  // Apresentação pelas regras
  const expected = METHOD_SHAPE[input.method];
  const proposal = { ...input.presentation, normalized: normalize !== "none" };
  if (input.method !== "descriptive" && proposal.shape !== expected) {
    corrections.push(t("O método {metodo} se apresenta como \"{esperado}\", não \"{proposto}\".", { metodo: input.method, esperado: expected, proposto: proposal.shape }));
    proposal.shape = expected;
  }
  const presentation = choosePresentation(proposal, lang);
  corrections.push(...presentation.corrections);

  // Custo
  const rows = infos.map((d) => Math.round((d.events ?? d.rowCount) * fractionInPeriod(d, period.from, period.to)));
  const rowsFull = rows.reduce((a, b) => a + b, 0);
  const sample = sampleFor(input.method, spatialUnit, timeUnit, t);
  const rowsPreview = Math.round(rowsFull * sample.fraction);
  const dbSecondsFull = Math.max(0.1, Math.round(((rowsFull * METHOD_FACTOR[input.method]) / ROWS_PER_SECOND) * 10) / 10);
  const withinBudget = dbSecondsFull <= BUDGET.dbSecondsPerQuery;
  if (!withinBudget) {
    risks.push(t("Execução estimada em {s} s, acima do limite de {max} s por consulta: reduzir o período ou a área.", { s: dbSecondsFull, max: BUDGET.dbSecondsPerQuery }));
  }

  // Riscos: do plano, das fontes e das amostras
  for (const d of infos) {
    for (const note of d.notes) risks.push(`${d.title}: ${note}`);
    if (d.spatialCoverage !== null && d.spatialCoverage < 0.95 && spatialUnit !== "city") {
      const pct = (d.spatialCoverage * 100).toLocaleString(LOCALE[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      risks.push(t("{fonte}: só {pct}% dos registros têm localização.", { fonte: d.title, pct }));
    }
  }
  for (const r of input.risks ?? []) if (r.trim()) risks.push(r.trim());

  return {
    questionReframed: input.question_reframed,
    hypothesis: input.hypothesis,
    sources: input.sources.map((s, i) => ({ dataset: s.dataset, title: infos[i].title, metric: s.metric, filters: s.filters ?? [] })),
    period,
    unit: `${t(UNIT_LABEL[spatialUnit])} × ${t(TIME_LABEL[timeUnit])}`,
    method: input.method,
    methodLabel: t(METHOD_LABEL[input.method]),
    window,
    normalize,
    normalizeLabel: t(NORMALIZE_LABEL[normalize]),
    presentation,
    cost: {
      rowsFull,
      rowsPreview,
      dbSecondsFull,
      // Prévia, execução e revisão crítica (review.ts) são determinísticas: nenhuma chamada à LLM.
      llmCallsPreview: 0,
      llmCallsFull: 0,
      withinBudget,
    },
    sample,
    risks: [...new Set(risks)],
    corrections,
    status: "aguardando_previa",
    spec: {
      ...input,
      sources: input.sources.map((s) => ({ dataset: s.dataset, metric: s.metric, filters: s.filters ?? [] })),
      period,
      spatial_unit: spatialUnit,
      time_unit: timeUnit,
      normalize,
      window: window ?? undefined,
      presentation: { ...input.presentation, shape: proposal.shape },
    },
  };
}
