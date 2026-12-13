import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { eventLine, parseFeedback, summarizeEvents, turnId } from "../lib/events.ts";

describe("eventos de produto", () => {
  it("linha com versão, data e campos fixos", () => {
    const line = JSON.parse(eventLine({ evt: "feedback", turn: "a".repeat(16), useful: true, reason: null }, 0));
    assert.deepEqual(line, { v: 1, at: "1970-01-01T00:00:00.000Z", evt: "feedback", turn: "a".repeat(16), useful: true, reason: null });
  });

  it("turno tem 16 hexadecimais", () => {
    assert.match(turnId(), /^[a-f0-9]{16}$/);
  });

  it("retorno: só formato conhecido, motivo só quando não foi útil", () => {
    const turn = "0123456789abcdef";
    assert.deepEqual(parseFeedback({ turn, useful: true }), { turn, useful: true, reason: null });
    assert.deepEqual(parseFeedback({ turn, useful: false, reason: "numero_errado" }), { turn, useful: false, reason: "numero_errado" });
    assert.equal(parseFeedback({ turn, useful: true, reason: "outro" }), null);
    assert.equal(parseFeedback({ turn, useful: false, reason: "qualquer texto" }), null);
    assert.equal(parseFeedback({ turn: "<script>", useful: true }), null);
    assert.equal(parseFeedback({ turn, useful: "sim" }), null);
    assert.equal(parseFeedback(null), null);
  });
});


describe("resumo dos eventos", () => {
  it("agrega custo, latência, violações e retorno por veredito; ignora o resto", () => {
    const t1 = "1".repeat(16);
    const t2 = "2".repeat(16);
    const lines = [
      `2026-12-13 INFO ${JSON.stringify({ v: 1, evt: "chat_turn", turn: t1, verdict: "direto", costUsd: 0.001, latencyMs: 8000, steps: 2, models: ["a"], numbersUnmatched: 0, causalTerms: 0 })}`,
      JSON.stringify({ v: 1, evt: "chat_turn", turn: t2, verdict: "estudo", costUsd: 0.002, latencyMs: 20000, steps: 4, models: ["a", "b"], numbersUnmatched: 1, causalTerms: 0 }),
      JSON.stringify({ v: 1, evt: "feedback", turn: t1, useful: true, reason: null }),
      JSON.stringify({ v: 1, evt: "feedback", turn: t2, useful: false, reason: "numero_errado" }),
      "linha qualquer",
      "{quebrado",
    ];
    const s = summarizeEvents(lines);
    assert.equal(s.turns, 2);
    assert.equal(s.costUsd, 0.003);
    assert.equal(s.multiModelTurns, 1);
    assert.equal(s.groundingViolations, 1);
    assert.deepEqual(s.latencyMs, { p50: 20000, p90: 20000 });
    assert.deepEqual(s.byVerdict.direto, { turns: 1, costUsd: 0.001, useful: 1, notUseful: 0 });
    assert.deepEqual(s.byVerdict.estudo, { turns: 1, costUsd: 0.002, useful: 0, notUseful: 1 });
    assert.deepEqual(s.feedback.reasons, { numero_errado: 1 });
  });
});
