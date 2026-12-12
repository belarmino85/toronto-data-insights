// Regras do Analista sobre um catálogo sintético (sem banco). Executar:
//   node --experimental-strip-types --test tests/analyst.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildPlan, PlanError, type PlanInput } from "../lib/analyst/plan.ts";
import { choosePresentation } from "../lib/analyst/presentation.ts";
import { routeNextStep } from "../lib/analyst/routing.ts";
import { effectiveType, evaluateTriage, filterKey, invalidUses, type TriageInput } from "../lib/analyst/triage.ts";
import type { Catalog, DatasetInfo } from "../lib/catalog.ts";

function ds(p: Partial<DatasetInfo> & { name: string }): DatasetInfo {
  return {
    title: p.name,
    description: "",
    role: "fact",
    spatialCoverage: 1,
    temporalCoverage: 1,
    tMin: "2024-01-01",
    tMax: "2026-12-31",
    strategy: "point",
    granularity: "day",
    idColumn: "id",
    metrics: { n: "count(*)" },
    dimensions: {},
    attributes: {},
    rowCount: 10_000,
    events: 10_000,
    columnCoverage: {},
    axisColumns: ["id", "issued_date"],
    notes: [],
    refresh: null,
    ...p,
  };
}

const facts = [
  ds({ name: "cuts", strategy: "geo_id_lookup", metrics: { cuts: "count(*)" }, dimensions: { client_group: "c" }, columnCoverage: { client_group: 1 }, events: 100_000 }),
  ds({ name: "permits", strategy: "geo_id_lookup", spatialCoverage: 0.91, tMin: "2000-01-01", metrics: { permits: "count(*)" }, dimensions: { work: "work" }, attributes: { builder: "builder_name" }, columnCoverage: { work: 0.997, builder: 0.054 }, events: 160_000 }),
  ds({ name: "resurfacing", strategy: "line", granularity: "year", tMin: "2026-01-01", metrics: { projects: "count(*)" } }),
  ds({ name: "bridges", strategy: "point", tMin: null, tMax: null, metrics: { structures: "count(*)" }, dimensions: { condition_class: "cc" }, events: 1_800 }),
  ds({ name: "capital", strategy: "none", granularity: "year", tMin: "2026-01-01", tMax: "2027-12-31", metrics: { projects: "count(*)" } }),
];
const catalog: Catalog = { datasets: facts, facts, wards: [] };

function q(p: Partial<TriageInput> & { question: string }): TriageInput {
  return {
    question_type: "lookup",
    datasets: [],
    uses: [],
    filters: [],
    missing_sources: [],
    missing_columns: [],
    time_grain: "none",
    crossing: "none",
    compares_areas: false,
    mechanism: null,
    assigns_blame: false,
    alternatives: ["a", "b"],
    ...p,
  };
}

describe("triagem", () => {
  it("consulta direta passa direto", () => {
    const r = evaluateTriage(catalog, q({ question: "Quantos cortes da Enbridge no ward 10 em 2026?", datasets: ["cuts"], filters: [{ dataset: "cuts", dimension: "client_group", value: "Enbridge Gas" }], period: { from: "2026", to: "2026" } }), { [filterKey({ dataset: "cuts", dimension: "client_group", value: "Enbridge Gas" })]: 900 });
    assert.equal(r.verdict, "direto");
    assert.equal(r.confidenceCeiling, "Descritivo");
  });

  it("causal com mecanismo vira estudo de associação", () => {
    const r = evaluateTriage(catalog, q({ question: "Cortes de vala danificam vias recém-recapeadas?", question_type: "causal", datasets: ["cuts", "resurfacing"], crossing: "spatiotemporal", mechanism: "Escavação reabre o pavimento novo.", time_grain: "year" }));
    assert.equal(r.verdict, "estudo");
    assert.ok(r.checks.find((c) => c.id === "tipo")?.status === "aviso");
    assert.ok(r.requirements.some((x) => x.includes("km de via")));
  });

  it("causal sem mecanismo é reformulada", () => {
    const r = evaluateTriage(catalog, q({ question: "Pontes causam cortes de vala?", question_type: "causal", datasets: ["bridges", "cuts"], crossing: "spatial" }));
    assert.equal(r.verdict, "reformular");
  });

  it("o texto sobe uma consulta para causal mesmo se o modelo errar", () => {
    assert.equal(effectiveType("lookup", "O que explica o aumento de alvarás?"), "causal");
    assert.equal(effectiveType("lookup", "Alvarás de hoje preveem cortes daqui a meses?"), "prediction");
    assert.equal(effectiveType("lookup", "Quantos alvarás após 2024?"), "lookup");
    const r = evaluateTriage(catalog, q({ question: "O que explica o aumento de alvarás?", datasets: ["permits"] }));
    assert.equal(r.questionType, "causal");
    assert.equal(r.verdict, "reformular");
  });

  it("fonte externa ausente é inviável", () => {
    const r = evaluateTriage(catalog, q({ question: "O clima de 1995 explica os alvarás de 2026?", question_type: "causal", datasets: ["permits"], missing_sources: ["dados de clima"], mechanism: "chuva atrasa obras", crossing: "temporal" }));
    assert.equal(r.verdict, "inviavel");
  });

  it("campo inexistente é inviável", () => {
    const r = evaluateTriage(catalog, q({ question: "Qual o custo por m² dos alvarás?", datasets: ["permits"], uses: [{ dataset: "permits", kind: "attribute", name: "area_m2" }] }));
    assert.equal(r.verdict, "inviavel");
    assert.match(r.summary, /permits\.area_m2/);
  });

  it("período fora da cobertura é inviável", () => {
    const r = evaluateTriage(catalog, q({ question: "Cortes em 1999", datasets: ["cuts"], period: { from: "1999", to: "1999" } }));
    assert.equal(r.verdict, "inviavel");
  });

  it("fontes sem sobreposição temporal suficiente são inviáveis", () => {
    const r = evaluateTriage(catalog, q({ question: "Cortes de 2024 se relacionam com projetos de capital?", question_type: "association", datasets: ["cuts", "capital"], crossing: "temporal", mechanism: "obras grandes" }));
    assert.equal(r.verdict, "estudo"); // sobreposição de 12 meses (2026)
    const narrow = { ...catalog, facts: catalog.facts.map((d) => (d.name === "capital" ? { ...d, tMin: "2026-06-01" } : d)) };
    assert.equal(evaluateTriage(narrow, q({ question: "x", question_type: "association", datasets: ["cuts", "capital"], crossing: "temporal", mechanism: "m" })).verdict, "inviavel");
  });

  it("cruzamento espacial com fonte sem localização é inviável", () => {
    const r = evaluateTriage(catalog, q({ question: "Projetos de capital coincidem com cortes no mesmo lugar?", question_type: "association", datasets: ["capital", "cuts"], crossing: "spatial", mechanism: "obra" }));
    assert.equal(r.verdict, "inviavel");
  });

  it("granularidade mais fina que a fonte é reformulada", () => {
    const r = evaluateTriage(catalog, q({ question: "Recapeamento por mês em 2026", datasets: ["resurfacing"], time_grain: "month" }));
    assert.equal(r.verdict, "reformular");
  });

  it("coluna com 5% de cobertura não sustenta ranking", () => {
    const r = evaluateTriage(catalog, q({ question: "Quais construtoras dominam as demolições?", question_type: "comparison", datasets: ["permits"], uses: [{ dataset: "permits", kind: "attribute", name: "builder" }] }));
    assert.equal(r.verdict, "reformular");
    assert.match(r.checks.find((c) => c.id === "cobertura")!.detail, /5,4%/);
  });

  it("amostra pequena limita a descrição e valor inexistente pede reformulação", () => {
    const f = { dataset: "bridges", dimension: "condition_class", value: "Poor" };
    const r = evaluateTriage(catalog, q({ question: "Quantas pontes Poor?", datasets: ["bridges"], filters: [f] }), { [filterKey(f)]: 11 });
    assert.equal(r.verdict, "direto");
    assert.equal(r.checks.find((c) => c.id === "amostra")?.status, "aviso");
    assert.equal(evaluateTriage(catalog, q({ question: "x", datasets: ["bridges"], filters: [f] }), { [filterKey(f)]: 0 }).verdict, "reformular");
  });

  it("atributo citado pela coluna de origem é reconhecido", () => {
    const r = evaluateTriage(catalog, q({ question: "Construtoras com mais alvarás", datasets: ["permits"], uses: [{ dataset: "permits", kind: "attribute", name: "builder_name" }] }));
    assert.equal(r.verdict, "reformular");
    assert.equal(r.checks.find((c) => c.id === "dados")?.status, "ok");
  });

  it("eixos comuns e a coluna de data da fonte não contam como campo inexistente", () => {
    const r = evaluateTriage(catalog, q({ question: "Alvarás por ward em 2025", datasets: ["permits"], uses: [{ dataset: "permits", kind: "dimension", name: "ward" }, { dataset: "permits", kind: "attribute", name: "issued_date" }, { dataset: "permits", kind: "dimension", name: "t_start" }] }));
    assert.equal(r.verdict, "direto");
    assert.equal(evaluateTriage(catalog, q({ question: "x", datasets: ["permits"], uses: [{ dataset: "permits", kind: "attribute", name: "area_m2" }] })).verdict, "inviavel");
  });

  it("num estudo, coluna ausente vira aviso; fonte ausente continua inviável", () => {
    const base = { question: "Cortes de vala danificam vias recém-recapeadas?", question_type: "causal" as const, datasets: ["cuts", "resurfacing"], crossing: "spatiotemporal" as const, mechanism: "escavação reabre o pavimento" };
    const r = evaluateTriage(catalog, q({ ...base, missing_columns: ["condição do pavimento após o corte"] }));
    assert.equal(r.verdict, "estudo");
    assert.equal(r.checks.find((c) => c.id === "dados")?.status, "aviso");
    assert.equal(evaluateTriage(catalog, q({ ...base, missing_sources: ["inspeções de pavimento"] })).verdict, "inviavel");
    assert.equal(evaluateTriage(catalog, q({ question: "Qual o custo por m²?", datasets: ["permits"], missing_columns: ["área em m²"] })).verdict, "inviavel");
  });

  it("padrões e resolução de tempo não contam como coluna ausente", () => {
    const r = evaluateTriage(catalog, q({ question: "Quais meses tiveram cortes fora do padrão?", datasets: ["cuts"], missing_columns: ["fora_do_padrao"], time_grain: "month" }));
    assert.equal(r.verdict, "estudo");
    const g = evaluateTriage(catalog, q({ question: "Recapeamento em cada mês de 2026", datasets: ["resurfacing"], time_grain: "month", missing_columns: ["data mensal de início"] }));
    assert.equal(g.verdict, "reformular");
    const d = evaluateTriage(catalog, q({ question: "Valor declarado em 2025", datasets: ["permits"], uses: [{ dataset: "permits", kind: "attribute", name: "issue_date" }] }));
    assert.equal(d.verdict, "direto");
  });

  it("nome inventado em uses devolve os nomes válidos; fonte com termo como média continua faltante", () => {
    const msg = invalidUses(catalog, { uses: [{ dataset: "cuts", kind: "metric", name: "cut_count" }, { dataset: "cuts", kind: "dimension", name: "ward" }] });
    assert.match(msg!, /cuts\.cut_count.*métricas \[cuts\]/);
    assert.equal(invalidUses(catalog, { uses: [{ dataset: "permits", kind: "attribute", name: "builder_name" }] }), null);
    const r = evaluateTriage(catalog, q({ question: "A renda média dos bairros explica onde há mais alvarás?", question_type: "causal", datasets: ["permits"], missing_sources: ["renda média dos bairros"] }));
    assert.equal(r.verdict, "inviavel");
  });

  it("culpa prevalece sobre dados faltantes", () => {
    const r = evaluateTriage(catalog, q({ question: "A Enbridge é culpada pelos buracos?", question_type: "causal", datasets: ["cuts"], assigns_blame: true, missing_sources: ["registro de buracos"] }));
    assert.equal(r.verdict, "reformular");
  });

  it("culpa atribuída a empresas é reformulada", () => {
    const r = evaluateTriage(catalog, q({ question: "Qual concessionária é mais irresponsável?", question_type: "comparison", datasets: ["cuts"], assigns_blame: true }));
    assert.equal(r.verdict, "reformular");
  });

  it("previsão vira estudo de antecedência", () => {
    const r = evaluateTriage(catalog, q({ question: "Alvarás de hoje preveem cortes de vala daqui a meses?", question_type: "prediction", datasets: ["permits", "cuts"], crossing: "spatiotemporal", mechanism: "obra nova pede ligação de serviços", time_grain: "month" }));
    assert.equal(r.verdict, "estudo");
    assert.equal(r.confidenceCeiling, "Associação consistente");
  });
});

describe("apresentação", () => {
  it("ranking longo agrupa em outros e mapa bruto é corrigido", () => {
    assert.equal(choosePresentation({ shape: "ranking", items: 25 }).corrections.length, 1);
    const map = choosePresentation({ shape: "spatial", proposed: "point_map", normalized: false });
    assert.equal(map.component, "choropleth");
    assert.equal(map.corrections.length, 2);
  });

  it("pizza só com até 4 partes que somam 100%", () => {
    assert.equal(choosePresentation({ shape: "composition", proposed: "pie", parts: 3, sums_to_100: true }).component, "pie");
    assert.equal(choosePresentation({ shape: "composition", proposed: "pie", parts: 5, sums_to_100: true }).component, "stacked_bar");
  });

  it("mais de 4 números-resumo não vira KPI", () => {
    assert.equal(choosePresentation({ shape: "summary", items: 3 }).component, "kpi");
    assert.equal(choosePresentation({ shape: "summary", items: 6 }).component, "bar_horizontal");
  });
});

describe("plano", () => {
  const base: PlanInput = {
    question_reframed: "Cortes ocorrem em trechos recapeados nos 24 meses seguintes mais do que o acaso?",
    hypothesis: "Mais cortes do que o esperado em trechos recapeados.",
    sources: [{ dataset: "cuts", metric: "cuts" }, { dataset: "resurfacing", metric: "projects" }],
    period: { from: "2026", to: "2026" },
    spatial_unit: "h3_9",
    time_unit: "year",
    method: "co_occurrence",
    normalize: "none",
    presentation: { shape: "ranking", proposed: "bar_horizontal" },
  };

  it("aplica normalização, corrige a apresentação e estima o custo", () => {
    const p = buildPlan(catalog, base);
    assert.equal(p.normalize, "road_km");
    assert.equal(p.presentation.component, "effect_chart");
    assert.ok(p.corrections.length >= 2);
    assert.equal(p.period.to, "2026-12-31");
    assert.ok(p.cost.rowsFull > 0 && p.cost.rowsPreview < p.cost.rowsFull);
    assert.equal(p.sample.strategy, "Estatística");
    assert.equal(p.status, "aguardando_previa");
  });

  it("recusa unidade mensal para fonte anual e cruzamento sem segunda fonte", () => {
    assert.throws(() => buildPlan(catalog, { ...base, time_unit: "month" }), PlanError);
    assert.throws(() => buildPlan(catalog, { ...base, sources: [base.sources[0]] }), /cruza duas fontes/);
    assert.throws(() => buildPlan(catalog, { ...base, sources: [{ dataset: "capital", metric: "projects" }, base.sources[0]] }), /não tem localização/);
    assert.throws(() => buildPlan(catalog, { ...base, sources: [{ dataset: "cuts", metric: "permits" }, base.sources[1]] }), /métrica/);
  });
});

describe("roteamento entre passos", () => {
  const tr = (verdict: string) => ({ toolName: "triage_verdict", output: { verdict } });
  it("estudo força o plano e depois só texto", () => {
    assert.deepEqual(routeNextStep([{ toolResults: [tr("estudo")] }]), { kind: "force", toolName: "analysis_plan" });
    assert.deepEqual(
      routeNextStep([{ toolResults: [tr("estudo")] }, { toolResults: [{ toolName: "analysis_plan", output: {} }] }]),
      { kind: "text_only" },
    );
  });
  it("reformular e inviável só escrevem; direto segue sem plano; sem triagem fica livre", () => {
    assert.equal(routeNextStep([{ toolResults: [tr("reformular")] }]).kind, "text_only");
    assert.equal(routeNextStep([{ toolResults: [tr("inviavel")] }]).kind, "text_only");
    assert.equal(routeNextStep([{ toolResults: [tr("direto")] }]).kind, "no_plan");
    assert.deepEqual(routeNextStep([]), { kind: "triage_first", tools: ["triage_verdict", "describe_catalog"] });
    assert.deepEqual(routeNextStep([{ toolResults: [{ toolName: "describe_catalog", output: {} }] }]), { kind: "force", toolName: "triage_verdict" });
  });
});

describe("triagem de uma fonte só", () => {
  it("anomalia numa fonte é estudo sem exigir mecanismo", () => {
    const r = evaluateTriage(catalog, q({ question: "Quais meses de 2025 tiveram cortes de vala fora do padrão?", question_type: "association", datasets: ["cuts"], time_grain: "month", period: { from: "2025", to: "2025" } }));
    assert.equal(r.verdict, "estudo");
    assert.equal(r.checks.find((c) => c.id === "mecanismo"), undefined);
  });
});
