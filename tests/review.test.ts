// Revisão crítica (P0-01): o nível de confiança sai das regras, nunca do texto do modelo.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { reviewStudy, type ReviewInput } from "../lib/analyst/review.ts";
import { translator } from "../lib/i18n/index.ts";

const t = translator("pt");

const co = (over: Partial<NonNullable<ReviewInput["co"]>> = {}): ReviewInput => ({
  mode: "full",
  method: "co_occurrence",
  spatialUnit: "h3_9",
  normalize: "none",
  co: { observed: 240, lift: 1.8, chanceRange: [0.85, 1.15], pValue: 0.005, unitsWithBoth: 80, ...over },
});

const lag = (over: Partial<NonNullable<ReviewInput["lag"]>> = {}): ReviewInput => ({
  mode: "full",
  method: "lead_lag",
  spatialUnit: "ward",
  normalize: "none",
  lag: { units: 25, periods: 36, bestLag: 3, bestR: 0.31, bestPValue: 0.005, lags: Array(7).fill({}), ...over },
});

const corr = (over: Partial<NonNullable<ReviewInput["corr"]>> = {}, extra: Partial<ReviewInput> = {}): ReviewInput => ({
  mode: "full",
  method: "correlate",
  spatialUnit: "h3_9",
  normalize: "road_km",
  corr: { rho: 0.42, interval: [0.3, 0.52], pValue: 0.002, n: 800, ...over },
  ...extra,
});

describe("revisão crítica", () => {
  it("prévia, descritivo e anomalias ficam em Descritivo", () => {
    assert.equal(reviewStudy({ ...co(), mode: "preview" }, t).level, "Descritivo");
    assert.equal(reviewStudy({ mode: "full", method: "descriptive", spatialUnit: "ward", normalize: "area_km2" }, t).level, "Descritivo");
    const a = reviewStudy({ mode: "full", method: "anomalies", spatialUnit: "ward", normalize: "none", anom: { tested: 600, flagged: 2 } }, t);
    assert.equal(a.level, "Descritivo");
    assert.equal(a.checks.find((c) => c.id === "multiplas")?.status, "ok");
  });

  it("coocorrência: forte e ampla é consistente; sem folga é fraca; amostra pequena ou acaso rebaixam", () => {
    const strong = reviewStudy(co(), t);
    assert.equal(strong.level, "Associação consistente");
    assert.equal(strong.direction, "positiva");
    assert.equal(reviewStudy(co({ pValue: 0.03 }), t).level, "Associação fraca");
    assert.equal(reviewStudy(co({ observed: 60 }), t).level, "Associação fraca", "acima do mínimo, abaixo do amplo");
    assert.equal(reviewStudy(co({ observed: 20 }), t).level, "Descritivo");
    assert.equal(reviewStudy(co({ lift: 1.1, pValue: 0.2 }), t).level, "Descritivo");
    assert.equal(reviewStudy(co({ lift: 1.12, pValue: 0.04 }), t).level, "Descritivo", "dentro da faixa do acaso");
    const scaled = reviewStudy(co({ coarser: { res: 8, lift: 1.4, chanceRange: [0.9, 1.1], pValue: 0.005 } }), t);
    assert.equal(scaled.level, "Associação consistente");
    assert.equal(scaled.checks.find((c) => c.id === "escala")?.status, "ok");
    const fragile = reviewStudy(co({ coarser: { res: 8, lift: 1.02, chanceRange: [0.9, 1.1], pValue: 0.4 } }), t);
    assert.equal(fragile.level, "Associação fraca", "o efeito some em res. 8");
    assert.equal(fragile.checks.find((c) => c.id === "escala")?.status, "limitado");
    assert.equal(reviewStudy(co({ pValue: null }), t).level, "Descritivo");
  });

  it("defasagem usa o valor-p corrigido pelo máximo e exige série longa", () => {
    assert.equal(reviewStudy(lag(), t).level, "Associação consistente");
    assert.equal(reviewStudy(lag({ bestPValue: 0.2 }), t).level, "Descritivo");
    assert.equal(reviewStudy(lag({ periods: 10 }), t).level, "Descritivo", "7 defasagens pedem 12 períodos");
    assert.equal(reviewStudy(lag({ bestPValue: undefined }), t).level, "Descritivo", "resultado antigo sem correção");
    assert.equal(reviewStudy(lag({ units: 1 }), t).level, "Descritivo", "uma série só fica abaixo do mínimo de unidades");
  });

  it("correlação entre áreas exige normalização e blocos de vizinhas para passar de fraca", () => {
    const spatial = reviewStudy(corr(), t);
    assert.equal(spatial.level, "Associação fraca");
    assert.equal(spatial.checks.find((c) => c.id === "espacial")?.status, "limitado");
    const blocked = reviewStudy(corr({ blocks: 120 }), t);
    assert.equal(blocked.level, "Associação consistente");
    assert.equal(blocked.checks.find((c) => c.id === "espacial")?.status, "ok");
    assert.equal(reviewStudy(corr({ blocks: 8 }), t).level, "Associação fraca", "poucos blocos");
    assert.equal(reviewStudy(corr({}, { normalize: "none" }), t).level, "Descritivo");
    assert.equal(reviewStudy(corr({ rho: -0.4, interval: [-0.5, -0.3] }, { spatialUnit: "city", normalize: "none" }), t).direction, "negativa");
    assert.equal(reviewStudy(corr({ interval: [-0.05, 0.4], pValue: 0.08 }), t).level, "Descritivo");
    assert.equal(reviewStudy(corr({ n: 12 }), t).level, "Descritivo");
  });

  it("textos saem no idioma pedido", () => {
    const en = reviewStudy(co(), translator("en"));
    assert.equal(en.checks[0].label, "Minimum sample");
  });
});
