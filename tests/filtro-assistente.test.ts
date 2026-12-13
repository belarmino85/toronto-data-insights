// Assistente do filtro (D3): prompt e leitura da resposta do modelo, sem modelo.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assistantPrompt, firstJson, parseAssistantAnswer, type AssistenteDs } from "../lib/queries/filtro_assistente.ts";
import type { Cond, Group } from "../lib/queries/tabela.ts";

const ds: AssistenteDs = {
  name: "alvaras",
  title: "Alvarás de construção",
  idColumn: "permit_num",
  origin: "curated",
  columnTypes: { permit_num: "VARCHAR", work: "VARCHAR", est_const_cost: "DOUBLE", issued_date: "DATE", ward: "VARCHAR", ativo: "BOOLEAN", geometry: "GEOMETRY", _interno: "VARCHAR" },
  columns: { work: { description: "Tipo de obra", values: { Demolition: "Demolição", "New Building": "Construção nova" } }, est_const_cost: { description: "Valor declarado", unit: "CAD" } },
};

describe("assistente do filtro: prompt", () => {
  it("lista só as colunas da grade, com tipo, descrição e valores conhecidos", () => {
    const p = assistantPrompt(ds, "en", "2026-12-13");
    assert.match(p, /- work \(text\): Tipo de obra Valores: "Demolition", "New Building"\./);
    assert.match(p, /- est_const_cost \(num\): Valor declarado \[CAD\]/);
    assert.match(p, /- issued_date \(date\)/);
    assert.doesNotMatch(p, /geometry|_interno/);
    assert.match(p, /Hoje é 2026-12-13/);
    assert.match(p, /inglês/);
    assert.match(p, /Nunca escreva SQL/);
  });
});

describe("assistente do filtro: resposta", () => {
  it("acha o JSON mesmo cercado de texto e de bloco de código", () => {
    assert.deepEqual(firstJson('Aqui está:\n```json\n{"a": {"b": "x}"}}\n```'), { a: { b: "x}" } });
    assert.equal(firstJson("sem json"), null);
  });

  it("aceita uma ficha válida, com grupo aninhado e ordenação", () => {
    const text = JSON.stringify({
      where: {
        join: "and",
        items: [
          { column: "work", op: "eq", value: "Demolition" },
          { column: "issued_date", op: "between", value: "2025", value2: "2025" },
          { join: "or", items: [{ column: "est_const_cost", op: "gt", value: 1000000 }, { column: "ward", op: "in", values: ["10", "12"] }] },
        ],
      },
      sort: [{ column: "est_const_cost", desc: true }],
    });
    const r = parseAssistantAnswer(text, ds);
    assert.deepEqual(r.ignored, []);
    assert.equal(r.where?.items.length, 3);
    assert.equal((r.where?.items[2] as Group).join, "or");
    assert.deepEqual(r.sort, [{ column: "est_const_cost", desc: true }]);
    assert.equal(r.note, undefined);
  });

  it("descarta coluna inventada, operador errado para o tipo e valor faltando, e diz o motivo no idioma", () => {
    const text = JSON.stringify({
      where: {
        join: "and",
        items: [
          { column: "custo_m2", op: "gt", value: 10 },
          { column: "est_const_cost", op: "contains", value: "1" },
          { column: "work", op: "eq" },
          { column: "work", op: "drop_table", value: "x" },
          { column: "work", op: "contains", value: "demol" },
        ],
      },
      sort: [{ column: "inexistente" }],
    });
    const r = parseAssistantAnswer(text, ds, "fr");
    assert.deepEqual(r.where, { join: "and", items: [{ column: "work", op: "contains", value: "demol" }] });
    assert.equal(r.ignored.length, 5);
    assert.ok(r.ignored.some((x) => /custo_m2/.test(x)));
    assert.ok(r.ignored.some((x) => /opérateur inconnu/.test(x)));
    assert.ok(r.ignored.some((x) => /Tri par colonne inconnue : inexistente/.test(x)));
    assert.equal(r.sort, undefined);
  });

  it("converte sim/não e lista em value para o formato da ficha", () => {
    const r = parseAssistantAnswer('{"where":{"join":"and","items":[{"column":"ativo","op":"eq","value":true},{"column":"ward","op":"in","value":["01","02"]}]}}', ds);
    assert.deepEqual(r.where?.items, [
      { column: "ativo", op: "eq", value: "true" },
      { column: "ward", op: "in", values: ["01", "02"] },
    ] satisfies Cond[]);
  });

  it("grupo de uma condição vira condição; grupo vazio some", () => {
    const r = parseAssistantAnswer('{"where":{"join":"and","items":[{"join":"or","items":[{"column":"work","op":"contains","value":"x"}]},{"join":"or","items":[]}]}}', ds);
    assert.deepEqual(r.where, { join: "and", items: [{ column: "work", op: "contains", value: "x" }] });
  });

  it("sem filtro possível: mantém a nota do modelo ou explica no idioma", () => {
    assert.deepEqual(parseAssistantAnswer('{"where": null, "note": "Não há coluna de bairro."}', ds), { ignored: [], note: "Não há coluna de bairro." });
    assert.match(parseAssistantAnswer('{"where": null}', ds, "en").note ?? "", /Nothing in the request/);
    assert.match(parseAssistantAnswer("desculpe, não sei", ds, "fr").note ?? "", /L'assistant n'a pas renvoyé de filtre/);
  });

  it("respeita o limite de condições", () => {
    const items = Array.from({ length: 35 }, (_, i) => ({ column: "work", op: "contains", value: `v${i}` }));
    const r = parseAssistantAnswer(JSON.stringify({ where: { join: "or", items } }), ds);
    assert.equal(r.where?.items.length, 30);
    assert.equal(r.ignored.length, 5);
  });
});
