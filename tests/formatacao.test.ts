// Formatação condicional da aba Dados: regras, limites da coluna inteira e leitura do navegador.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { atende, colunasComLimites, estilo, opsPara, parseRegras, tiposPara, type Regra } from "../lib/study/formatacao.ts";

const lim = { min: 0, max: 100, mediana: 40, media: 50 };
const alphaOf = (bg?: string) => Number(/, ([\d.]+)\)$/.exec(bg ?? "")?.[1] ?? NaN);

describe("formatação: escala e barra", () => {
  it("escala cresce com o valor e usa os limites da coluna, não da página", () => {
    const r: Regra[] = [{ id: "1", column: "v", tipo: "escala" }];
    const a = alphaOf(estilo(r, "v", "num", 10, lim).background);
    const b = alphaOf(estilo(r, "v", "num", 90, lim).background);
    assert.ok(a < b);
    assert.ok(b <= 0.45, "opacidade limitada para manter o texto legível");
    assert.deepEqual(estilo(r, "v", "num", null, lim), {});
    assert.deepEqual(estilo(r, "v", "num", 10, undefined), {}, "sem limites, sem cor");
  });
  it("barra parte do zero; negativos vão para o outro lado", () => {
    const r: Regra[] = [{ id: "1", column: "v", tipo: "barra" }];
    assert.deepEqual(estilo(r, "v", "num", 50, lim).barra?.de, 0);
    assert.equal(estilo(r, "v", "num", 50, lim).barra?.ate, 50);
    const mixed = estilo(r, "v", "num", -25, { min: -50, max: 50 }).barra!;
    assert.equal(mixed.ate, 50);
    assert.equal(mixed.de, 25);
    assert.match(mixed.cor, /234, 88, 12/);
    assert.equal(estilo(r, "v", "num", 50, { min: 40, max: 100 }).barra?.ate, 50, "faixa inclui o zero mesmo com mínimo positivo");
  });
  it("divergente usa a mediana por padrão e pinta os dois lados", () => {
    const r: Regra[] = [{ id: "1", column: "v", tipo: "divergente" }];
    assert.match(estilo(r, "v", "num", 90, lim).background!, /37, 99, 235/);
    assert.match(estilo(r, "v", "num", 10, lim).background!, /234, 88, 12/);
    assert.equal(alphaOf(estilo(r, "v", "num", 40, lim).background), 0, "no centro, sem cor");
    assert.match(estilo([{ id: "1", column: "v", tipo: "divergente", centro: 75 }], "v", "num", 80, lim).titulo!, /Acima do centro \(75\)/);
  });
});

describe("formatação: destaque", () => {
  it("compara números como número e textos sem maiúsculas", () => {
    assert.equal(atende({ id: "1", column: "v", tipo: "destaque", op: "gt", value: "9" }, 10, "num"), true, "10 > 9 numérico, não textual");
    assert.equal(atende({ id: "1", column: "v", tipo: "destaque", op: "between", value: "20", value2: "5" }, "7,5", "num"), true);
    assert.equal(atende({ id: "1", column: "t", tipo: "destaque", op: "contains", value: "GAS" }, "Enbridge Gas", "text"), true);
    assert.equal(atende({ id: "1", column: "t", tipo: "destaque", op: "eq", value: "none" }, "None", "text"), true);
    assert.equal(atende({ id: "1", column: "t", tipo: "destaque", op: "empty" }, "  ", "text"), true);
    assert.equal(atende({ id: "1", column: "d", tipo: "destaque", op: "lt", value: "2020" }, "2019-05-01", "date"), true);
    assert.equal(atende({ id: "1", column: "v", tipo: "destaque", op: "gt", value: "abc" }, 10, "num"), false);
  });
  it("destaque atendido tem a última palavra no fundo e explica a cor", () => {
    const r: Regra[] = [
      { id: "1", column: "v", tipo: "escala" },
      { id: "2", column: "v", tipo: "destaque", op: "gte", value: "80", cor: "negativo" },
    ];
    const s = estilo(r, "v", "num", 90, lim);
    assert.match(s.background!, /220, 38, 38/);
    assert.match(s.titulo!, /maior ou igual a 80/);
    assert.match(estilo(r, "v", "num", 10, lim).background!, /37, 99, 235/);
  });
});

describe("formatação: regras", () => {
  it("tipos e operadores por tipo de coluna", () => {
    assert.deepEqual(tiposPara("text"), ["destaque"]);
    assert.ok(tiposPara("num").includes("barra"));
    assert.ok(!opsPara("text").includes("gt"));
  });
  it("lê do navegador descartando o malformado e limita a 10", () => {
    const raw = [
      { id: "1", column: "v", tipo: "escala" },
      { id: "2", column: "v", tipo: "pinta-tudo" },
      { id: "3", column: "v", tipo: "destaque", op: "drop" },
      { id: "4", column: "v", tipo: "destaque", op: "gt", value: "1", cor: "roxo" },
      ...Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, column: "v", tipo: "barra" })),
    ];
    const r = parseRegras(raw);
    assert.equal(r.length, 10);
    assert.equal(r[1].cor, "atencao");
    assert.deepEqual(colunasComLimites(r), ["v"]);
    assert.deepEqual(parseRegras("lixo"), []);
  });
});
