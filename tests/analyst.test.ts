// Regras do Analista sobre um catálogo sintético (sem banco). Executar:
//   node --experimental-strip-types --test tests/analyst.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildPlan, commonPeriod, PlanError, type PlanInput } from "../lib/analyst/plan.ts";
import { trimHistory } from "../lib/chat/history.ts";
import { anomalies, benjaminiHochberg, coOccurrence, correlate, h3Parent, leadLag, rng, twoSidedP, type UnitPeriodCount } from "../lib/analyst/stats.ts";
import { choosePresentation } from "../lib/analyst/presentation.ts";
import { MAX_QUERIES_PER_TURN, MAX_STEPS, routeNextStep } from "../lib/analyst/routing.ts";
import { answeredAndSuggested } from "../lib/chat/stop.ts";
import { effectiveType, evaluateTriage, filterKey, invalidUses, pairKey, type TriageInput } from "../lib/analyst/triage.ts";
import { crossAxes, fontesInstruction, parseFontes, scopeCatalog, suggestFontes } from "../lib/chat/fontes.ts";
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
    columns: {},
    columnTypes: {},
    axisColumns: ["id", "issued_date"],
    notes: [],
    refresh: null,
    keywords: [],
    ...p,
  };
}

const facts = [
  ds({ name: "cuts", strategy: "geo_id_lookup", metrics: { cuts: "count(*)" }, dimensions: { client_group: "c" }, columnCoverage: { client_group: 1 }, events: 100_000 }),
  ds({ name: "permits", strategy: "geo_id_lookup", spatialCoverage: 0.91, tMin: "2000-01-01", metrics: { permits: "count(*)" }, dimensions: { work: "work" }, attributes: { builder: "builder_name" }, columnCoverage: { work: 0.997, builder: 0.054, application_date: 1, issued_date: 0.91, completed_date: 0 }, columns: { application_date: { description: "Data do pedido." }, issued_date: { description: "Data da emissão." }, completed_date: { description: "Conclusão; vazia." }, builder_name: { description: "Construtora." } }, events: 160_000 }),
  ds({ name: "resurfacing", strategy: "line", granularity: "year", tMin: "2026-01-01", metrics: { projects: "count(*)" } }),
  ds({ name: "bridges", strategy: "point", tMin: null, tMax: null, metrics: { structures: "count(*)" }, dimensions: { condition_class: "cc" }, events: 1_800 }),
  ds({ name: "capital", strategy: "none", granularity: "year", tMin: "2026-01-01", tMax: "2027-12-31", metrics: { projects: "count(*)" } }),
];
const catalog: Catalog = { datasets: facts, facts, concepts: [], wards: [] };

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
  it("comparar áreas: contagem pedida responde em contagem; taxa pedida normaliza; estudo sempre normaliza", () => {
    const base = { question: "Quais os 3 wards que mais possuem cortes?", datasets: ["cuts"], compares_areas: true };
    const count = evaluateTriage(catalog, q({ ...base, measure: "contagem" }));
    assert.equal(count.verdict, "direto");
    assert.ok(count.requirements.some((r) => /contagem bruta, sem normalizar/.test(r)));
    assert.ok(!count.requirements.some((r) => /^Normalizar/.test(r)));
    const unsaid = evaluateTriage(catalog, q(base));
    assert.ok(!unsaid.requirements.some((r) => /^Normalizar/.test(r)), "sem dizer, vale a leitura literal");
    const rate = evaluateTriage(catalog, q({ ...base, question: "Quais wards têm mais cortes por km de via?", measure: "taxa" }));
    assert.ok(rate.requirements.some((r) => /^Normalizar por km²/.test(r)));
    const study = evaluateTriage(catalog, q({ question: "Cortes coincidem com recapeamento?", question_type: "association", datasets: ["cuts", "resurfacing"], crossing: "spatial", mechanism: "m", measure: "contagem" }));
    assert.ok(study.requirements.some((r) => /^Normalizar/.test(r)), "estudo espacial normaliza mesmo com contagem");
  });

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

  it("células em comum entre as fontes: zero pede reformular, poucas avisam", () => {
    const input = q({ question: "Cortes de vala danificam vias recém-recapeadas?", question_type: "causal", datasets: ["cuts", "resurfacing"], crossing: "spatiotemporal", mechanism: "Escavação reabre o pavimento novo.", time_grain: "year" });
    const key = pairKey("resurfacing", "cuts");
    assert.equal(key, pairKey("cuts", "resurfacing"));
    assert.equal(evaluateTriage(catalog, input, {}, "pt", { [key]: 0 }).verdict, "reformular");
    const few = evaluateTriage(catalog, input, {}, "pt", { [key]: 12 });
    assert.equal(few.verdict, "estudo");
    assert.ok(few.checks.some((c) => c.id === "espacial" && c.status === "aviso" && /12 células/.test(c.detail)));
    assert.equal(evaluateTriage(catalog, input, {}, "pt", { [key]: 400 }).checks.filter((c) => c.id === "espacial").length, 1);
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

  it("tempo de espera do alvará: colunas documentadas entram no cálculo; campo vazio reprova; construtora só se for usada", () => {
    const wait = q({
      question: "Qual é a média de tempo de espera para emissão de alvarás?",
      datasets: ["permits"],
      uses: [
        { dataset: "permits", kind: "column", name: "application_date", role: "calculo" },
        { dataset: "permits", kind: "column", name: "issued_date", role: "calculo" },
      ],
    });
    assert.equal(invalidUses(catalog, wait), null);
    assert.equal(evaluateTriage(catalog, wait).verdict, "direto");
    // O erro relatado: a construtora (5,4%) listada sem necessidade derruba a pergunta
    const noisy = { ...wait, uses: [...wait.uses, { dataset: "permits", kind: "attribute" as const, name: "builder", role: "agrupamento" as const }] };
    assert.equal(evaluateTriage(catalog, noisy).verdict, "reformular");
    // Coluna documentada e vazia continua barrada pela cobertura
    const done = q({ question: "Quanto tempo leva para concluir uma obra?", datasets: ["permits"], uses: [{ dataset: "permits", kind: "column", name: "completed_date", role: "calculo" }] });
    assert.equal(evaluateTriage(catalog, done).verdict, "reformular");
    assert.match(invalidUses(catalog, { uses: [{ dataset: "permits", kind: "column", name: "nao_existe" }] })!, /colunas \[application_date/);
  });

  it("período aplicado só a uma das fontes não reprova a outra", () => {
    const base = q({
      question: "Quantas pontes em condição ruim ficam em wards com recapeamento previsto para 2026?",
      datasets: ["bridges", "resurfacing"],
      period: { from: "2026", to: "2026" },
    });
    const bridges = { ...facts[3], tMin: "2024-01-01", tMax: "2025-01-01" };
    const cat: Catalog = { ...catalog, facts: [facts[0], facts[1], facts[2], bridges, facts[4]], datasets: [facts[0], facts[1], facts[2], bridges, facts[4]] };
    assert.equal(evaluateTriage(cat, base).verdict, "inviavel");
    assert.equal(evaluateTriage(cat, { ...base, period_datasets: ["resurfacing"] }).verdict, "direto");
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
    assert.equal(p.normalize, "none");
    assert.equal(buildPlan(catalog, { ...base, method: "correlate", presentation: { shape: "two_measures" } }).normalize, "road_km");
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

  it("retrato fica fora dos métodos temporais; normalizador vem do manifesto", () => {
    const snap = { ...facts[3], tMin: "2020-01-01", tMax: "2026-12-31", timeKind: "snapshot" as const };
    const cuts = { ...facts[0], normalizeBy: "address_points" as const };
    const cat: Catalog = { ...catalog, facts: [cuts, facts[1], facts[2], snap, facts[4]], datasets: [cuts, facts[1], facts[2], snap, facts[4]] };
    const two = [{ dataset: "cuts", metric: "cuts" }, { dataset: "bridges", metric: "structures" }];
    assert.throws(() => buildPlan(cat, { ...base, sources: two, method: "lead_lag", spatial_unit: "ward", time_unit: "year", period: { from: "2025", to: "2026" } }), /retrato/);
    const corr = buildPlan(cat, { ...base, sources: two, method: "correlate", spatial_unit: "ward", time_unit: "year", period: { from: "2025", to: "2026" }, presentation: { shape: "two_measures" } });
    assert.equal(corr.normalize, "address_points", "declarado no manifesto");
  });

  it("fonte com datas suspeitas nos testes de conteúdo fica fora dos métodos temporais", () => {
    const bad = { ...facts[1], temporalOk: false };
    const cat: Catalog = { ...catalog, facts: [facts[0], bad, facts[2], facts[3], facts[4]], datasets: [facts[0], bad, facts[2], facts[3], facts[4]] };
    const two = [{ dataset: "cuts", metric: "cuts" }, { dataset: bad.name, metric: Object.keys(bad.metrics)[0] }];
    assert.throws(() => buildPlan(cat, { ...base, sources: two, method: "co_occurrence" }), /datas suspeitas/);
  });
});

describe("plano: correções para a execução", () => {
  const base: PlanInput = {
    question_reframed: "q",
    hypothesis: "h",
    sources: [{ dataset: "resurfacing", metric: "projects" }, { dataset: "cuts", metric: "cuts" }],
    period: { from: "2026", to: "2026" },
    spatial_unit: "centreline",
    time_unit: "year",
    method: "co_occurrence",
    normalize: "none",
    window: { months: 18, distance_m: 50 },
    presentation: { shape: "effect" },
  };

  it("devolve o plano corrigido em spec, que a execução revalida", () => {
    const p = buildPlan(catalog, base);
    assert.equal(p.spec.spatial_unit, "h3_9");
    assert.equal(p.spec.window?.months, 24);
    assert.equal(p.spec.period.to, "2026-12-31");
    assert.equal(p.sample.kind, "units");
    assert.ok(p.corrections.some((c) => /trecho de via/.test(c)));
    assert.ok(p.corrections.some((c) => /aproximada/.test(c)));
    assert.deepEqual(buildPlan(catalog, p.spec).spec, p.spec);
  });

  it("recorta o período ao trecho em que todas as fontes têm dados", () => {
    const wide = buildPlan(catalog, { ...base, method: "correlate", sources: [{ dataset: "cuts", metric: "cuts" }, { dataset: "permits", metric: "permits" }], spatial_unit: "ward", time_unit: "month", period: { from: "2020", to: "2026" } });
    assert.deepEqual(wide.spec.period, { from: "2024-01-01", to: "2026-12-31" });
    assert.ok(wide.corrections.some((c) => /recortado/.test(c)));
    assert.deepEqual(buildPlan(catalog, wide.spec).spec.period, wide.spec.period, "revalidar não recorta de novo");
    // Fonte publicada até o dia 14: o mês parcial sai, porque pareceria uma queda
    const late = ds({ name: "late", tMin: "2023-03-10", tMax: "2025-06-14" });
    assert.deepEqual(commonPeriod([facts[0], late], { from: "2024-01-01", to: "2026-12-31" }, "month"), { from: "2024-01-01", to: "2025-05-31" });
    assert.deepEqual(commonPeriod([late], { from: "2023-01-01", to: "2023-12-31" }, "month"), { from: "2023-04-01", to: "2023-12-31" });
    // Ano parcial: recuar esvaziaria o período, então a borda parcial fica
    assert.deepEqual(commonPeriod([late], { from: "2025-01-01", to: "2025-12-31" }, "year"), { from: "2025-01-01", to: "2025-06-14" });
    assert.equal(commonPeriod([facts[0], ds({ name: "old", tMin: "2010-01-01", tMax: "2012-12-31" })], { from: "2010-01-01", to: "2026-12-31" }, "month"), null);
  });

  it("filtro na célula vira ward; anomalia exige mês; um filtro por fonte", () => {
    const f = buildPlan(catalog, { ...base, method: "correlate", sources: [{ dataset: "cuts", metric: "cuts", filters: [{ dimension: "client_group", value: "x" }] }, { dataset: "permits", metric: "permits" }], time_unit: "month", period: { from: "2025", to: "2025" } });
    assert.equal(f.spec.spatial_unit, "ward");
    assert.throws(() => buildPlan(catalog, { ...base, method: "anomalies", sources: [base.sources[0]] }), /time_unit = month/);
    assert.throws(() => buildPlan(catalog, { ...base, method: "lead_lag" }), /co_occurrence/);
    assert.equal(buildPlan(catalog, { ...base, spatial_unit: "ward" }).spec.spatial_unit, "h3_9");
    assert.throws(
      () => buildPlan(catalog, { ...base, sources: [{ dataset: "cuts", metric: "cuts", filters: [{ dimension: "client_group", value: "a" }, { dimension: "client_group", value: "b" }] }, base.sources[0]] }),
      /um filtro por fonte/,
    );
  });
});

/** Inteiro aleatório em [lo, hi]. */
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

describe("métodos com efeito sintético conhecido", () => {
  function coData(planted: boolean) {
    const r = rng(7);
    const a: UnitPeriodCount[] = [];
    const b: UnitPeriodCount[] = [];
    for (let u = 0; u < 300; u++) {
      const unit = `u${u}`;
      const pa = int(r, 0, 17);
      a.push({ unit, period: pa, n: 1 });
      for (let k = 0; k < 4; k++) b.push({ unit, period: int(r, 0, 23), n: 1 });
      if (planted && r() < 0.5) for (let k = 0; k < 2; k++) b.push({ unit, period: pa + int(r, 0, 3), n: 1 });
    }
    const all = new Map<number, number>();
    for (const x of b) all.set(x.period, (all.get(x.period) ?? 0) + 1);
    return { a, b, all: [...all].map(([period, n]) => ({ period, n })) };
  }

  it("coocorrência: efeito plantado sai acima da faixa do acaso; ruído fica dentro", () => {
    const e = coData(true);
    const s = coOccurrence(e.a, e.b, e.all, { window: 3, permutations: 199, seed: 1 });
    assert.ok((s.lift as number) > 1.3, `lift ${s.lift}`);
    assert.ok((s.lift as number) > (s.chanceRange[1] as number));
    assert.ok((s.pValue as number) < 0.01);
    const n = coData(false);
    const z = coOccurrence(n.a, n.b, n.all, { window: 3, permutations: 199, seed: 1 });
    assert.ok((z.lift as number) >= (z.chanceRange[0] as number) && (z.lift as number) <= (z.chanceRange[1] as number), `lift ${z.lift} fora de ${z.chanceRange}`);
    assert.ok((z.pValue as number) > 0.05);
  });

  function lagData(planted: boolean) {
    const r = rng(11);
    const a: number[][] = [];
    const b: number[][] = [];
    for (let u = 0; u < 40; u++) {
      const ra = Array.from({ length: 48 }, () => int(r, 0, 10));
      a.push(ra);
      b.push(ra.map((_, t) => (planted && t >= 3 ? ra[t - 3] : int(r, 0, 10)) + int(r, 0, 4)));
    }
    return { a, b };
  }

  it("defasagem: B copia A com 3 meses de atraso e o pico sai em 3; ruído sem pico", () => {
    const e = lagData(true);
    const s = leadLag(e.a, e.b, { maxLag: 6, permutations: 99, seed: 1 });
    assert.equal(s.bestLag, 3);
    const peak = s.lags[3];
    assert.ok((peak.r as number) > (peak.hi as number));
    assert.ok((s.bestPValue as number) <= 0.02, `p ${s.bestPValue}`);
    assert.ok((s.bestR as number) > (s.maxHi as number));
    const n = lagData(false);
    const z = leadLag(n.a, n.b, { maxLag: 6, permutations: 99, seed: 1 });
    assert.ok(Math.abs(z.bestR as number) < 0.2, `r ${z.bestR}`);
    // Escolher o maior de 7 picos de ruído não pode parecer achado depois da correção pelo máximo
    assert.ok((z.bestPValue as number) > 0.05, `p ${z.bestPValue}`);
    // Uma série só (cidade): o pico continua em 3 e o acaso vem do deslocamento circular
    const one = leadLag([e.a[0]], [e.b[0]], { maxLag: 6, permutations: 99, seed: 1 });
    assert.equal(one.bestLag, 3);
    assert.ok(one.permutations > 0 && (one.lags[3].r as number) > (one.lags[3].hi as number));
  });

  it("correlação: relação plantada tem intervalo acima de zero; ruído inclui zero", () => {
    const r = rng(3);
    const x = Array.from({ length: 80 }, () => r() * 10);
    const y = x.map((v) => v + r() * 6);
    const s = correlate(x, y, { permutations: 499, bootstrap: 299, seed: 1 });
    assert.ok((s.rho as number) > 0.5 && (s.interval[0] as number) > 0 && (s.pValue as number) < 0.01);
    const yn = x.map(() => r() * 10);
    const z = correlate(x, yn, { permutations: 499, bootstrap: 299, seed: 1 });
    assert.ok((z.interval[0] as number) < 0 && (z.interval[1] as number) > 0, `intervalo ${z.interval}`);
  });

  it("anomalias: o pico plantado é o primeiro; ruído estável não gera alerta", () => {
    const r = rng(5);
    const series = new Map<string, Map<number, number>>();
    for (let u = 0; u < 50; u++) series.set(`u${u}`, new Map(Array.from({ length: 36 }, (_, t) => [t, int(r, 7, 13)] as [number, number])));
    assert.equal(anomalies(series, { from: 12, to: 35, threshold: 3, limit: 5 }).flagged, 0);
    // Limiar baixo em 1.200 combinações de ruído largo: muitas passam do limiar, nenhuma sobrevive à correção
    const wide = new Map<string, Map<number, number>>();
    for (let u = 0; u < 50; u++) wide.set(`w${u}`, new Map(Array.from({ length: 36 }, (_, t) => [t, int(r, 0, 20)] as [number, number])));
    const loose = anomalies(wide, { from: 12, to: 35, threshold: 1, limit: 5 });
    assert.ok(loose.aboveThreshold > 100, `acima do limiar: ${loose.aboveThreshold}`);
    assert.equal(loose.flagged, 0);
    series.get("u7")!.set(30, 40);
    const s = anomalies(series, { from: 12, to: 35, threshold: 3, limit: 5 });
    assert.equal(s.items[0].unit, "u7");
    assert.equal(s.items[0].period, 30);
    assert.ok(s.items[0].qValue < 0.05);
  });

  it("célula-pai H3 por bits: hexadecimal ou decimal, só para resolução mais grossa", () => {
    assert.equal(h3Parent("8928308280fffff", 7), "872830828ffffff");
    assert.equal(h3Parent(BigInt("0x8928308280fffff").toString(), 7), "872830828ffffff");
    assert.equal(h3Parent("8928308280fffff", 9), "8928308280fffff");
    assert.equal(h3Parent("8928308280fffff", 10), null);
    assert.equal(h3Parent("ward-10", 7), null);
    assert.equal(h3Parent("123", 7), null, "não é célula");
  });

  it("correlação por blocos: confusão entre bairros não passa; relação entre vizinhas passa", () => {
    const r = rng(9);
    const blocks: string[] = [];
    const x: number[] = [];
    const yConf: number[] = [];
    const yReal: number[] = [];
    for (let b = 0; b < 40; b++) {
      const level = r() * 10; // o mesmo nível do bairro em x e em y, sem relação dentro dele
      for (let k = 0; k < 10; k++) {
        blocks.push(`b${b}`);
        const xi = level + r() * 3;
        x.push(xi);
        yConf.push(level + r() * 3);
        yReal.push(xi + r() * 3);
      }
    }
    const opts = { permutations: 199, bootstrap: 0, seed: 1 };
    assert.ok((correlate(x, yConf, opts).pValue as number) < 0.01, "sem blocos, o gradiente vira associação");
    const blocked = correlate(x, yConf, { ...opts, blocks });
    assert.equal(blocked.blocks, 40);
    assert.ok((blocked.pValue as number) > 0.05, `p ${blocked.pValue}`);
    assert.ok((correlate(x, yReal, { ...opts, blocks }).pValue as number) < 0.01);
    const boot = correlate(x, yReal, { permutations: 0, bootstrap: 99, seed: 1, blocks });
    assert.ok((boot.interval[0] as number) > 0);
  });

  it("valor-p bilateral e ajuste de Benjamini-Hochberg", () => {
    assert.ok(Math.abs(twoSidedP(1.959964) - 0.05) < 1e-5);
    assert.ok(Math.abs(twoSidedP(-3) - 0.0026998) < 1e-6);
    assert.deepEqual(benjaminiHochberg([0.01, 0.04, 0.03, 0.005]).map((v) => Math.round(v * 1e6) / 1e6), [0.02, 0.04, 0.04, 0.02]);
    // Testes sem valor-p guardado contam em m
    assert.deepEqual(benjaminiHochberg([0.01], 10), [0.1]);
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

describe("histórico enviado ao servidor", () => {
  const big = { type: "tool-run_query", output: { rows: "x".repeat(400_000) } };
  const msg = (role: string) => ({ role, parts: [{ type: "text", text: "oi" }, big], metadata: { ctx: "abc" } });
  it("envia só texto das perguntas e metadado das respostas, começando numa pergunta", () => {
    const t = trimHistory([msg("assistant"), msg("user"), msg("assistant"), msg("user")]);
    assert.equal(t.length, 3);
    assert.equal(t[0].role, "user");
    assert.deepEqual(t[0].parts, [{ type: "text", text: "oi" }]);
    assert.deepEqual(t[1].parts, []);
    assert.deepEqual(t[1].metadata, { ctx: "abc" });
    assert.ok(JSON.stringify(t).length < 1000);
    assert.equal(trimHistory(Array.from({ length: 30 }, (_, i) => msg(i % 2 ? "assistant" : "user"))).length, 10);
  });
});

describe("parada do turno", () => {
  const step = (text: string, ...tools: string[]) => ({ text, toolCalls: tools.map((toolName) => ({ toolName })) });
  it("para nas sugestões quando o resultado já foi comentado", () => {
    assert.equal(answeredAndSuggested({ steps: [step("", "triage_verdict"), step("", "run_query"), step("São 1.509 endereços.", "suggest_next_steps")] }), true);
  });
  it("não para se o modelo sugeriu sem comentar o resultado", () => {
    assert.equal(answeredAndSuggested({ steps: [step("Vou cruzar.", "run_query"), step("", "suggest_next_steps")] }), false);
  });
  it("não para sem sugestões; para quando não houve consulta de dados e há texto", () => {
    assert.equal(answeredAndSuggested({ steps: [step("ok", "run_query")] }), false);
    assert.equal(answeredAndSuggested({ steps: [step("", "triage_verdict"), step("Não dá.", "suggest_next_steps")] }), true);
  });
});

describe("grupos de modelos", () => {
  it("separa pagos de gratuitos e respeita o tamanho máximo", async () => {
    const { modelGroups } = await import("../lib/llm_groups.ts");
    assert.deepEqual(modelGroups(["a/pago", "b:free", "c:free", "d:free", "e:free"]), [["a/pago"], ["b:free", "c:free", "d:free"], ["e:free"]]);
    assert.deepEqual(modelGroups(["a:free", "b/pago", "c/pago"]), [["a:free"], ["b/pago", "c/pago"]]);
    const { roleOrder } = await import("../lib/llm_groups.ts");
    assert.deepEqual(roleOrder("rapido", ["p1", "p2"], []), ["p1", "p2"], "sem lista própria, usa a principal");
    assert.deepEqual(roleOrder("rapido", ["p1", "p2"], ["r1", "p2"]), ["r1", "p2", "p1"], "a principal fica como reserva");
    assert.deepEqual(roleOrder("principal", ["p1"], ["r1"]), ["p1"]);
    assert.deepEqual(modelGroups(["a:free", "openrouter/free", "b/pago"]), [["a:free", "openrouter/free"], ["b/pago"]], "o roteador gratuito é gratuito");
  });
  it("modelos de janela menor saem quando o pedido não cabe", async () => {
    const { fitsContext, estimateTokens, isFreeModelId } = await import("../lib/llm_groups.ts");
    assert.equal(isFreeModelId("openrouter/free"), true);
    assert.equal(isFreeModelId("meta/muse-ember"), false);
    assert.equal(estimateTokens(300), 100);
    assert.equal(fitsContext("openrouter/free", 150_000), true);
    assert.equal(fitsContext("openrouter/free", 190_000), false, "10% de folga sobre 200K");
    assert.equal(fitsContext("nvidia/nemotron-3.5-super-vl:free", 900_000), true, "sem limite conhecido, cabe");
  });
});

describe("limite de passos", () => {
  it("o último passo é só texto, para o turno nunca terminar sem resposta", () => {
    const triage = { toolResults: [{ toolName: "triage_verdict", output: { verdict: "direto" } }] };
    const query = { toolResults: [{ toolName: "run_query", output: {} }] };
    assert.equal(routeNextStep([triage, query]).kind, "no_plan");
    assert.deepEqual(routeNextStep([triage, ...Array(MAX_STEPS - 2).fill(query)]), { kind: "text_only" });
  });
  it("depois de MAX_QUERIES_PER_TURN consultas, só responde com o que tem", () => {
    const triage = { toolResults: [{ toolName: "triage_verdict", output: { verdict: "direto" } }] };
    const query = { toolResults: [{ toolName: "run_query", output: {} }] };
    assert.equal(routeNextStep([triage, ...Array(MAX_QUERIES_PER_TURN - 1).fill(query)]).kind, "no_plan");
    assert.equal(routeNextStep([triage, ...Array(MAX_QUERIES_PER_TURN).fill(query)]).kind, "no_more_queries");
  });
});

describe("fontes do estudo", () => {
  const ref = ds({ name: "address_points", role: "reference", metrics: {} });
  const full: Catalog = {
    datasets: [...facts, ref],
    facts,
    concepts: [
      { name: "ponto", title: "Ponto de endereço", description: "", howToCross: "", columns: [{ dataset: "cuts", column: "a", format: "" }, { dataset: "permits", column: "b", format: "" }, { dataset: "address_points", column: "c", format: "" }] },
      { name: "so_ponte", title: "Estrutura", description: "", howToCross: "", columns: [{ dataset: "bridges", column: "x", format: "" }] },
    ],
    wards: [],
  };
  const names = facts.map((d) => d.name);

  it("aceita só fatos do catálogo, sem repetição, até 5", () => {
    assert.deepEqual(parseFontes("cuts,permits,cuts,address_points,'x", names), ["cuts", "permits"]);
    assert.deepEqual(parseFontes(["bridges", 3, "capital"], names), ["bridges", "capital"]);
    assert.equal(parseFontes("", names), null);
    assert.equal(parseFontes({}, names), null);
    assert.equal(parseFontes([...names, ...names], names)!.length, 5);
  });

  it("o catálogo do estudo tem as fontes escolhidas e os eixos de referência", () => {
    const c = scopeCatalog(full, ["cuts", "bridges"]);
    assert.deepEqual(c.datasets.map((d) => d.name), ["cuts", "bridges", "address_points"]);
    assert.deepEqual(c.facts.map((d) => d.name), ["cuts", "bridges"]);
    assert.deepEqual(c.concepts.find((x) => x.name === "ponto")!.columns.map((x) => x.dataset), ["cuts", "address_points"]);
    assert.equal(scopeCatalog(full, null), full);
    assert.equal(fontesInstruction(null, (n) => n), "");
    assert.match(fontesInstruction(["cuts"], () => "Cortes"), /Cortes/);
  });

  it("na triagem, fonte que existe mas está fora do estudo não é dita inexistente", () => {
    const withKw: Catalog = { ...full, facts: full.facts.map((d) => (d.name === "cuts" ? { ...d, keywords: ["corte de vala", "vala"] } : d)) };
    const c = scopeCatalog(withKw, ["bridges"]);
    assert.ok(c.outside!.some((d) => d.name === "cuts"));
    const r = evaluateTriage(c, q({ question: "Cortes de vala perto de pontes", question_type: "association", datasets: ["bridges", "cuts"], missing_sources: ["cortes de vala", "registro de buracos"], mechanism: "m", crossing: "spatial" }));
    assert.equal(r.verdict, "inviavel");
    const detail = r.checks.find((x) => x.id === "dados")!.detail;
    assert.match(detail, /Fora das fontes do estudo: .*\(adicione no topo da tela\)/);
    assert.match(detail, /Não existe na plataforma: registro de buracos\./);
    assert.doesNotMatch(detail, /Não existe na plataforma: .*cuts/);
    // sem escolha de fontes, o texto continua o mesmo
    assert.match(evaluateTriage(full, q({ question: "x", datasets: ["cuts"], missing_sources: ["buracos"] })).checks.find((x) => x.id === "dados")!.detail, /^Não existe na plataforma: buracos\.$/);
  });

  it("sugere fontes fora do estudo pelo começo das palavras, com o motivo", () => {
    const fs = [
      { name: "bridges", title: "Pontes", keywords: ["ponte", "viaduto"] },
      { name: "permits", title: "Alvarás", keywords: ["alvara"] },
      { name: "cuts", title: "Cortes", keywords: ["vala", "bell"] },
    ];
    assert.deepEqual(
      suggestFontes("Alvarás perto de PONTES em más condições?", fs, []).map((s) => [s.name, s.reason]),
      [["bridges", 'a pergunta fala em "ponte"'], ["permits", 'a pergunta fala em "alvara"']],
    );
    assert.deepEqual(suggestFontes("Alvarás por ward", fs, ["permits"]), []);
    // termo já coberto por uma fonte do estudo não sugere outra fonte com o mesmo termo
    const fire = [
      { name: "fire_incidents", title: "Incendios atendidos pelos bombeiros", keywords: ["incendios", "bombeiros"] },
      { name: "fire_2012", title: "Ocorrencias dos bombeiros, 2012", keywords: ["bombeiros"] },
    ];
    assert.deepEqual(suggestFontes("Quais wards tiveram mais incêndios atendidos pelos bombeiros?", fire, ["fire_incidents"]), []);
    assert.deepEqual(suggestFontes("ocorrências dos bombeiros", fire, []).map((s) => s.name), ["fire_incidents", "fire_2012"]);
    // "bell" não casa no meio de "rebelde"; "vala" casa em "valas"
    assert.deepEqual(suggestFontes("um bairro rebelde com valas", fs, []).map((s) => s.name), ["cuts"]);
  });

  it("palavra já coberta pelo estudo não sugere outra fonte, mesmo com termo diferente; recusa vale na conversa", () => {
    const fs = [
      { name: "bridge_structures", title: "Pontes", keywords: ["ponte", "viaduto"] },
      { name: "building_permits_active", title: "Alvarás ativos", keywords: ["alvara", "licenca de construcao", "construcao"] },
      { name: "pontes_2024", title: "Inventario de pontes, versao congelada", keywords: ["inventario", "pontes", "versao", "congelada"] },
      { name: "alvaras_enc", title: "Alvaras encerrados desde 2017", keywords: ["alvaras", "encerrados"] },
    ];
    const q = "nos 3 wards que mais possuem pontes em bom estados, quantos alvarás de construção ativos existem? mostre apenas estes dados num mapa";
    assert.deepEqual(suggestFontes(q, fs, ["bridge_structures", "building_permits_active"]), []);
    // sem as fontes no estudo, sugere; recusadas, não voltam
    assert.deepEqual(suggestFontes("alvarás encerrados", fs, ["bridge_structures"]).map((s) => s.name), ["building_permits_active", "alvaras_enc"]);
    const none = { names: new Set<string>(), terms: new Set<string>() };
    assert.deepEqual(suggestFontes("alvarás encerrados", fs, ["bridge_structures"], 3, { ...none, names: new Set(["alvaras_enc"]) }).map((s) => s.name), ["building_permits_active"]);
    // termo dispensado não traz outra fonte pelo mesmo termo
    const more = [...fs, { name: "pontes_2019", title: "Pontes 2019", keywords: ["pontes"] }];
    assert.deepEqual(suggestFontes("pontes", more, [], 3, { names: new Set(["pontes_2024"]), terms: new Set(["pontes"]) }).map((s) => s.name), ["bridge_structures"]);
    // palavra nova ("encerrados") ainda motiva a sugestão mesmo com alvarás ativos no estudo
    assert.deepEqual(suggestFontes("alvarás encerrados", fs, ["building_permits_active"]).map((s) => [s.name, s.hit]), [["alvaras_enc", "encerrados"]]);
  });

  it("explica como duas fontes cruzam", () => {
    const [cuts, permits, , bridges, capital] = facts;
    assert.deepEqual(crossAxes(cuts, permits, full.concepts), ["ward e célula H3", "mês", "ponto de endereço"]);
    assert.deepEqual(crossAxes(bridges, cuts), ["ward e célula H3"]);
    assert.deepEqual(crossAxes(capital, bridges), []);
  });
});

describe("idiomas: triagem e plano em inglês e francês", () => {
  it("detecta pergunta causal, de previsão e de associação em inglês e francês", () => {
    assert.equal(effectiveType("lookup", "Do road cuts damage newly resurfaced roads?"), "causal");
    assert.equal(effectiveType("lookup", "Why are there more permits in ward 10?"), "causal");
    assert.equal(effectiveType("lookup", "Les coupes de chaussée endommagent-elles les rues resurfacées?"), "causal");
    assert.equal(effectiveType("lookup", "Pourquoi y a-t-il plus de permis?"), "causal");
    assert.equal(effectiveType("comparison", "Can we predict road cuts next year?"), "prediction");
    assert.equal(effectiveType("comparison", "Peut-on prévoir les coupes de chaussée?"), "prediction");
    assert.equal(effectiveType("lookup", "Is there a relationship between permits and road cuts?"), "association");
    assert.equal(effectiveType("lookup", "Y a-t-il un lien entre les permis et les coupes?"), "association");
    assert.equal(effectiveType("lookup", "How many road cuts were there in 2025?"), "lookup");
  });

  it("textos da triagem no idioma pedido; veredito, nível e instrução ao modelo não mudam", () => {
    const input = q({ question: "Do road cuts damage resurfaced roads?", question_type: "causal", datasets: ["bridges", "cuts"], crossing: "spatial" });
    const pt = evaluateTriage(catalog, input);
    const en = evaluateTriage(catalog, input, {}, "en");
    const fr = evaluateTriage(catalog, input, {}, "fr");
    assert.equal(en.verdict, pt.verdict);
    assert.equal(en.confidenceCeiling, pt.confidenceCeiling);
    assert.equal(en.next, pt.next);
    assert.match(en.checks.find((c) => c.id === "tipo")!.detail, /^Causal question with no mechanism/);
    assert.match(fr.checks.find((c) => c.id === "tipo")!.detail, /^Question causale sans mécanisme/);
    assert.equal(en.understood[0], "Sources: bridges and cuts.");
    assert.equal(fr.understood[0], "Sources : bridges et cuts.");
    // os rótulos dos critérios seguem em português: o cartão os traduz
    assert.equal(en.checks[0].label, pt.checks[0].label);
  });

  it("plano: correções, rótulos e amostra no idioma; o spec não muda", () => {
    const base: PlanInput = {
      question_reframed: "q",
      hypothesis: "h",
      sources: [{ dataset: "cuts", metric: "cuts" }, { dataset: "resurfacing", metric: "projects" }],
      period: { from: "2026", to: "2026" },
      spatial_unit: "h3_9",
      time_unit: "year",
      method: "co_occurrence",
      normalize: "none",
      presentation: { shape: "ranking", proposed: "bar_horizontal" },
    };
    const pt = buildPlan(catalog, base);
    const en = buildPlan(catalog, base, "en");
    const fr = buildPlan(catalog, base, "fr");
    assert.deepEqual(en.spec, pt.spec);
    assert.equal(en.sample.strategy, "Statistical");
    assert.equal(fr.sample.strategy, "Statistique");
    assert.match(en.methodLabel, /^Co-occurrence in space and time/);
    assert.equal(en.unit, "H3 cell res. 9 × year");
    assert.equal(fr.presentation.label, "Graphique d'effet (observé contre attendu par hasard)");
    assert.ok(en.corrections.some((c) => c.startsWith("Proposed: Horizontal bars. By the rules: Effect chart")));
  });

  it("erro do plano: mensagem em português, tradução pela chave", () => {
    try {
      buildPlan(catalog, {
        question_reframed: "q",
        hypothesis: "h",
        sources: [{ dataset: "cuts", metric: "cuts" }],
        period: { from: "2026", to: "2026" },
        spatial_unit: "ward",
        time_unit: "month",
        method: "correlate",
        normalize: "none",
        presentation: { shape: "two_measures" },
      });
      assert.fail("deveria recusar");
    } catch (e) {
      assert.ok(e instanceof PlanError);
      assert.equal(e.message, "correlate cruza duas fontes; com uma só, use anomalies ou descriptive.");
      assert.equal(e.in("en"), "correlate crosses two sources; with only one, use anomalies or descriptive.");
    }
  });

  it("regras de apresentação no idioma", () => {
    const en = choosePresentation({ shape: "ranking", items: 25 }, "en");
    assert.equal(en.label, "Horizontal bars");
    assert.equal(en.corrections[0], "25 items: show the first 15 and group the rest as \"other\".");
    assert.ok(en.rules.includes("Alternative table with the same data (accessibility)."));
  });
});

describe("idiomas: sugestão de fontes", () => {
  it("termos em inglês e francês dos manifestos sugerem a fonte; o eixo de cruzamento sai no idioma", () => {
    const fs = [
      { name: "bridges", title: "Bridges", keywords: ["ponte", "bridge", "pont", "viaduc"] },
      { name: "cuts", title: "Road cuts", keywords: ["vala", "road cut", "coupe de chaussee", "coupes de chaussee"] },
    ];
    assert.deepEqual(suggestFontes("Which bridges are in poor condition?", fs, []).map((s) => s.hit), ["bridge"]);
    assert.deepEqual(suggestFontes("Combien de coupes de chaussée près des ponts?", fs, []).map((s) => s.name), ["bridges", "cuts"]);
    const en = (k: string) => ({ "ward e célula H3": "ward and H3 cell", "mês": "month" })[k] ?? k;
    assert.deepEqual(crossAxes(facts[0], facts[1], [], en), ["ward and H3 cell", "month"]);
  });
});
