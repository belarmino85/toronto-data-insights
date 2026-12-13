import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { checkGolden, numbersIn, summarizeGolden } from "../lib/eval/golden.ts";

describe("eval de exatidão", () => {
  it("colhe números das saídas, ignorando SQL e parâmetros", () => {
    const out = { sql: "LIMIT 3", params: [2025], rows: [{ ward: "10", value: "36093" }, { rate: 1.5 }], kpi: { atual: 10 } };
    assert.deepEqual(numbersIn(out).sort((a, b) => a - b), [1.5, 10, 10, 36093]);
  });

  it("contagem exata; taxa com tolerância relativa", () => {
    assert.equal(checkGolden([36093], [36092], 0).pass, false);
    assert.equal(checkGolden([36093], [36093], 0).pass, true);
    assert.equal(checkGolden([15.4922], [15.5], 0.005).pass, true);
    assert.deepEqual(checkGolden([1, 2], [1], 0).missing, [2]);
  });

  it("pass^k exige acerto em todas as repetições", () => {
    const s = summarizeGolden({
      a: [{ pass: true, ms: 10, calls: 2 }, { pass: true, ms: 20, calls: 2 }],
      b: [{ pass: true, ms: 30, calls: 3 }, { pass: false, ms: 40, calls: 5 }],
    });
    assert.equal(s.accuracy, 0.75);
    assert.equal(s.passK, 0.5);
  });

  it("gabaritos gravados batem com as perguntas", () => {
    const g = JSON.parse(readFileSync("eval/golden.answers.json", "utf8"));
    assert.match(g.db_sha256_12, /^[a-f0-9]{12}$/);
    for (const q of g.perguntas) assert.ok(q.valores.length > 0 && q.valores.every((v: unknown) => typeof v === "number"), q.id);
  });
});
