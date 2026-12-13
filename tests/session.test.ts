import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { reviewStudy, type ReviewInput } from "../lib/analyst/review.ts";
import { addTest, previousPValues, signSession, studyKey, verifySession } from "../lib/analyst/session.ts";
import { translator } from "../lib/i18n/index.ts";

const t = translator("pt");
const secret = "segredo-de-teste";

const co = (pValue: number, sessionPValues?: number[]): ReviewInput => ({
  mode: "full",
  method: "co_occurrence",
  spatialUnit: "ward",
  normalize: "none",
  co: { observed: 400, lift: 1.5, chanceRange: [0.9, 1.1], pValue, unitsWithBoth: 20 },
  sessionPValues,
});

describe("testes da sessão", () => {
  it("assinatura: aceita a própria lista e recusa adulteração e validade vencida", () => {
    const now = 1_000_000;
    const s = addTest(null, "a", 0.02, now);
    const token = signSession(s, secret);
    assert.deepEqual(verifySession(token, secret, now + 1000), s);
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...s, tests: [] })).toString("base64url");
    assert.equal(verifySession(`${forged}.${sig}`, secret, now), null, "apagar testes quebra a assinatura");
    assert.equal(verifySession(`${payload}.${sig}`, "outro", now), null);
    assert.equal(verifySession(token, secret, now + 25 * 60 * 60 * 1000), null, "vence em 24 h");
    assert.equal(verifySession(undefined, secret, now), null);
  });

  it("refazer o mesmo plano não conta como teste novo", () => {
    const k = studyKey({ method: "co_occurrence", x: 1 });
    assert.equal(k, studyKey({ method: "co_occurrence", x: 1 }));
    assert.notEqual(k, studyKey({ method: "co_occurrence", x: 2 }));
    let s = addTest(null, k, 0.01);
    s = addTest(s, k, 0.01);
    s = addTest(s, "outro", 0.3);
    assert.equal(s.tests.length, 2);
    assert.deepEqual(previousPValues(s, k), [0.3]);
  });

  it("a revisão corrige o valor-p pelos outros estudos da sessão", () => {
    assert.equal(reviewStudy(co(0.004), t).level, "Associação consistente");
    const many = reviewStudy(co(0.004, Array(15).fill(0.6)), t);
    assert.equal(many.checks.find((c) => c.id === "sessao")?.status, "limitado");
    assert.equal(many.level, "Descritivo", "um acerto em 16 tentativas não se distingue do acaso");
    const few = reviewStudy(co(0.004, [0.5]), t);
    assert.equal(few.checks.find((c) => c.id === "sessao")?.status, "ok");
    assert.equal(few.level, "Associação consistente");
  });
});
