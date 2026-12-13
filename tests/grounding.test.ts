// Conferência dos números do texto final contra as saídas das ferramentas (P0-04).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { causalTerms, checkGrounding, collectFacts, extractNumbers, GroundingRecorder } from "../lib/chat/grounding.ts";

const rank = {
  rows: [
    { key: "10", label: "Ward 10, Spadina", value: 1234, rate: 12.5 },
    { key: "13", label: "Ward 13", value: 987, rate: 9.75 },
  ],
  caveats: [],
};

describe("números do texto", () => {
  it("lê os formatos de pt, en e fr e ignora anos, wards e partes de data", () => {
    const pt = extractNumbers("Em 2025, o Ward 10 teve 1.234 cortes (12,5 por km); em 2025-03 houve 45,2% e 3 meses de pico.", "pt");
    assert.deepEqual(
      pt.map((t) => [t.raw, t.values[0]]),
      [
        ["1.234", 1234],
        ["12,5", 12.5],
        ["45,2%", 45.2],
      ],
    );
    assert.equal(extractNumbers("1,234 cuts and 12.5 per km", "en")[0].values[0], 1234);
    assert.equal(extractNumbers("1 234 coupes", "fr")[0].values[0], 1234);
    assert.equal(extractNumbers("cerca de 1,2 mil alvarás", "pt")[0].values[0] * extractNumbers("cerca de 1,2 mil alvarás", "pt")[0].scale, 1200);
    assert.equal(extractNumbers("nos 25 wards e 24 meses", "pt").length, 0, "inteiros que descrevem o recorte");
    assert.equal(extractNumbers("código `SELECT 4567` e 4567", "pt").length, 1, "código não conta");
  });
});

describe("conferência", () => {
  it("números das saídas, totais, variações e arredondamento conferem", () => {
    const text = "O Ward 10 lidera com 1.234 cortes, 12,5 por km de via; o Ward 13 vem depois com 987. Juntos somam 2.221, 25% a mais no primeiro.";
    const r = checkGrounding(text, [rank], "pt");
    assert.equal(r.unmatched.length, 0, r.unmatched.join(", "));
    assert.equal(r.checked, 5);
    // 9,75 arredondado para 9,8 confere; 9,9 não
    assert.deepEqual(checkGrounding("taxa de 9,8 por km", [rank], "pt").unmatched, []);
    assert.deepEqual(checkGrounding("taxa de 9,9 por km", [rank], "pt").unmatched, ["9,9"]);
  });

  it("número inventado aparece como não conferido; o da pergunta não", () => {
    const r = checkGrounding("Foram 5.678 cortes no total e 1.234 no Ward 10.", [rank], "pt");
    assert.deepEqual(r.unmatched, ["5.678"]);
    assert.deepEqual(checkGrounding("Os 500 maiores alvarás somam 1.234.", [rank], "pt", "quais os 500 maiores alvarás?").unmatched, []);
  });

  it("percentual confere com fração e aproximação aceita 5%", () => {
    assert.deepEqual(checkGrounding("A cobertura é de 91,4%.", [{ spatialCoverage: 0.914 }], "pt").unmatched, []);
    assert.deepEqual(checkGrounding("cerca de 1.200 cortes", [rank], "pt").unmatched, []);
    assert.deepEqual(checkGrounding("1.200 cortes", [rank], "pt").unmatched, ["1.200"]);
  });

  it("ignora tempos de execução e lê números em texto das linhas", () => {
    const facts = collectFacts([{ elapsedMs: 4321, rows: [{ n: "77" }, { n: "23" }] }]);
    assert.ok(!facts.includes(4321));
    assert.ok(facts.includes(77) && facts.includes(100), "total da coluna");
  });

  it("só confere turnos que consultaram dados e só o texto do último passo", () => {
    const g = new GroundingRecorder();
    g.observe({ type: "start-step" });
    g.observe({ type: "text-delta", text: "Vou consultar 4.567 linhas." });
    g.observe({ type: "tool-result", toolName: "rank_by", output: rank });
    g.observe({ type: "start-step" });
    g.observe({ type: "text-delta", text: "O Ward 10 teve 1.234 cortes e 3.333 reclamações." });
    assert.deepEqual(g.report("pergunta", "pt"), { checked: 2, unmatched: ["3.333"], causal: [] });
    const textOnly = new GroundingRecorder();
    textOnly.observe({ type: "tool-result", toolName: "triage_verdict", output: {} });
    textOnly.observe({ type: "text-delta", text: "Reformule com 4.567 detalhes." });
    assert.deepEqual(textOnly.report("p", "pt"), { checked: 0, unmatched: [], causal: [] }, "sem dados, só a linguagem");
    assert.equal(new GroundingRecorder().report("p", "pt"), null);
  });
});

describe("linguagem de causa no texto final", () => {
  it("acha verbos de causa em frases afirmativas nos três idiomas", () => {
    assert.deepEqual(causalTerms("O recapeamento causa mais cortes de vala no ward 10.", "pt"), ["causa"]);
    assert.deepEqual(causalTerms("As obras levam a mais reclamações.", "pt"), ["levam a mais"]);
    assert.deepEqual(causalTerms("Resurfacing leads to more cuts.", "en"), ["leads to"]);
    assert.deepEqual(causalTerms("Le resurfaçage entraîne plus de coupes.", "fr"), ["entraîne"]);
  });

  it("ignora negação, explicações de exclusão e código", () => {
    assert.deepEqual(causalTerms("Isso não indica que uma coisa causa a outra.", "pt"), []);
    assert.deepEqual(causalTerms("This does not show that resurfacing causes cuts.", "en"), []);
    assert.deepEqual(causalTerms("Cela ne montre pas que les travaux causent des coupes.", "fr"), []);
    assert.deepEqual(causalTerms("12 records were excluded due to missing addresses.", "en"), []);
    assert.deepEqual(causalTerms("Coluna `causa_raiz` usada no filtro.", "pt"), []);
    assert.deepEqual(causalTerms("Associação fraca entre as duas fontes.", "pt"), []);
  });
});
