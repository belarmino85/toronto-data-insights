// Prévia e execução dos métodos analíticos contra o banco real, sem LLM. Executar: npm run test:db
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import type { PlanInput } from "../lib/analyst/plan.ts";
import { runStudy, StudyError } from "../lib/analyst/study.ts";
import { getCatalog, type Catalog } from "../lib/catalog.ts";
import { scopeCatalog } from "../lib/chat/fontes.ts";

let catalog: Catalog;
before(async () => {
  catalog = scopeCatalog(await getCatalog(), null);
});

// Pergunta do critério de saída da Fase 5.
const exit: PlanInput = {
  question_reframed: "Cortes de vala ocorrem em células com recapeamento nos 24 meses seguintes mais do que o esperado ao acaso?",
  hypothesis: "Mais cortes do que o esperado nas células recapeadas, de 0 a 2 anos depois do recapeamento.",
  sources: [{ dataset: "road_resurfacing", metric: "projects" }, { dataset: "utility_cut_permits", metric: "cuts" }],
  period: { from: "2023", to: "2027" },
  spatial_unit: "h3_9",
  time_unit: "year",
  method: "co_occurrence",
  normalize: "none",
  window: { months: 24 },
  presentation: { shape: "effect" },
};

describe("estudo: prévia, aprovação e execução", () => {
  it("prévia em amostra de unidades, sem faixa do acaso nem valor-p", async () => {
    const { result } = await runStudy(catalog, exit, "preview");
    assert.equal(result.mode, "preview");
    assert.equal(result.method, "co_occurrence");
    if (result.method !== "co_occurrence") return;
    assert.equal(result.co.chanceRange, null);
    assert.equal(result.co.pValue, null);
    assert.ok(result.co.observed > 0);
    assert.ok(result.queries.every((q) => q.sql.includes("hash(")));
  });

  it("execução completa exige o custo aprovado e devolve a faixa do acaso", async () => {
    await assert.rejects(runStudy(catalog, exit, "full"), StudyError);
    await assert.rejects(runStudy(catalog, exit, "full", { approved: { rowsFull: 10, dbSecondsFull: 0.1 } }), /custo mudou/);
    const { plan, result: preview } = await runStudy(catalog, exit, "preview");
    const { result } = await runStudy(catalog, exit, "full", { approved: { rowsFull: plan.cost.rowsFull, dbSecondsFull: plan.cost.dbSecondsFull } });
    assert.equal(result.mode, "full");
    // Compara com a execução completa, não com a estimativa de custo: a estimativa supõe registros
    // espalhados por igual na cobertura da fonte e fica baixa quando eles se concentram no fim.
    assert.ok(preview.records[1].value < result.records[1].value * 0.2, "a prévia lê só uma fração");
    if (result.method !== "co_occurrence") return assert.fail();
    assert.ok(result.co.lift !== null && result.co.chanceRange !== null && result.co.pValue !== null);
    // O nível vem da revisão crítica (review.ts), com o checklist no resultado.
    assert.ok(["Descritivo", "Associação fraca", "Associação consistente"].includes(result.level));
    assert.equal(result.review?.level, result.level);
    assert.ok(result.review?.checks.some((c) => c.id === "teste"));
    assert.equal(preview.level, "Descritivo", "prévia nunca passa de descritivo");
    const again = await runStudy(catalog, exit, "full", { approved: { rowsFull: plan.cost.rowsFull, dbSecondsFull: plan.cost.dbSecondsFull } });
    assert.equal(again.result.cached, true);
  });

  it("defasagem, correlação, anomalias e descrição rodam no banco", async () => {
    const two = [{ dataset: "building_permits_active", metric: "permits" }, { dataset: "utility_cut_permits", metric: "cuts" }];
    const lag = await runStudy(catalog, { ...exit, sources: two, method: "lead_lag", spatial_unit: "ward", time_unit: "month", period: { from: "2024-06", to: "2026-06" }, window: { months: 6 } }, "preview");
    assert.equal(lag.result.method === "lead_lag" && lag.result.lag.lags.length, 7);
    const cor = await runStudy(catalog, { ...exit, sources: two, method: "correlate", spatial_unit: "ward", time_unit: "month", period: { from: "2025", to: "2025" }, normalize: "road_km" }, "preview");
    assert.ok(cor.result.method === "correlate" && cor.result.corr.n > 0);
    const an = await runStudy(catalog, { ...exit, sources: [two[1]], method: "anomalies", spatial_unit: "ward", time_unit: "month", period: { from: "2025-07", to: "2025-12" } }, "preview");
    assert.ok(an.result.method === "anomalies" && an.result.anom.tested > 0);
    const de = await runStudy(catalog, { ...exit, sources: [two[1]], method: "descriptive", spatial_unit: "ward", time_unit: "month", period: { from: "2025", to: "2025" }, normalize: "road_km" }, "preview");
    assert.ok(de.result.method === "descriptive" && de.result.desc.items.length > 0);
  });
});
