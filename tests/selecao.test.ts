import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildAxisCountQuery, parseTableSpec, type TableSpec } from "../lib/queries/tabela.ts";
import {
  cruzarContagens,
  MAX_POR_PERGUNTA,
  mencaoEmCurso,
  mesmoConjunto,
  parseSelecoes,
  parseSelecoesEnviadas,
  problemaNoNome,
  selecoesCitadas,
  specDaSelecao,
  type Selecao,
} from "../lib/study/selecao.ts";

const sel = (nome: string, dataset = "building_permits_active"): Selecao => ({
  id: `s-${nome}`,
  nome,
  dataset,
  fonte: dataset,
  spec: { dataset },
  total: 10,
  criterios: "",
  dataVersion: null,
  at: "",
});

describe("seleções salvas", () => {
  it("cita pelo nome entre aspas, com @ ou solto, sem diferenciar maiúsculas e acentos", () => {
    const lista = [sel("Selecionados A"), sel("Selecionados B", "bridge_structures"), sel("Pontes Boas", "bridge_structures")];
    const q = "Considerando 'Selecionados A' e também @selecionados b, quantas ocorrências por região?";
    assert.deepEqual(selecoesCitadas(q, lista).map((s) => s.nome).sort(), ["Selecionados A", "Selecionados B"]);
    assert.deepEqual(selecoesCitadas("e as pontes boas?", lista).map((s) => s.nome), ["Pontes Boas"]);
    assert.deepEqual(selecoesCitadas("Selecionados", lista), []);
  });

  it("nome mais longo vence: 'Selecionados A2' não cita 'Selecionados A'", () => {
    const lista = [sel("Selecionados A"), sel("Selecionados A2")];
    assert.deepEqual(selecoesCitadas('compare "Selecionados A2"', lista).map((s) => s.nome), ["Selecionados A2"]);
    assert.deepEqual(selecoesCitadas('"Selecionados A2" e "Selecionados A"', lista).map((s) => s.nome).sort(), ["Selecionados A", "Selecionados A2"]);
  });

  it("no máximo 4 por pergunta", () => {
    const lista = ["a1", "a2", "a3", "a4", "a5"].map((n) => sel(n));
    assert.equal(selecoesCitadas("a1 a2 a3 a4 a5", lista).length, MAX_POR_PERGUNTA);
  });

  it("autocompletar: @ no início de palavra abre; dentro de e-mail ou com aspas, não", () => {
    assert.deepEqual(mencaoEmCurso("compare @Sele", 13), { start: 8, query: "Sele" });
    assert.deepEqual(mencaoEmCurso("@", 1), { start: 0, query: "" });
    assert.equal(mencaoEmCurso("fulano@mail", 11), null);
    assert.equal(mencaoEmCurso('@"Sele', 6), null);
  });

  it("nome: vazio, longo, com aspas ou repetido é recusado; renomear para o mesmo nome passa", () => {
    const lista = [sel("Selecionados A")];
    assert.ok(problemaNoNome("  ", lista));
    assert.ok(problemaNoNome("x".repeat(61), lista));
    assert.ok(problemaNoNome('A "b"', lista));
    assert.ok(problemaNoNome("selecionados a", lista));
    assert.equal(problemaNoNome("Selecionados A", lista, "s-Selecionados A"), null);
    assert.equal(problemaNoNome("Outra", lista), null);
  });

  it("o conjunto ignora colunas, ordem e página; filtro e recorte contam", () => {
    const base: TableSpec = { dataset: "d", where: { join: "and", items: [{ column: "status", op: "eq", value: "x" }] }, from: "2025" };
    assert.deepEqual(specDaSelecao({ ...base, columns: ["a"], sort: [{ column: "a" }], offset: 100, limit: 50 }), base);
    assert.ok(mesmoConjunto(base, { ...base, columns: ["b"] } as TableSpec));
    assert.ok(!mesmoConjunto(base, { ...base, to: "2025" }));
    assert.deepEqual(specDaSelecao({ dataset: "d", where: { join: "and", items: [] } }), { dataset: "d" });
  });

  it("lista guardada e envio: descarta o que não tem a forma esperada", () => {
    const ok = sel("A");
    assert.deepEqual(parseSelecoes([ok, { id: 1 }, { ...ok, id: "x", spec: { dataset: "outro" } }, null]), [ok]);
    const enviadas = parseSelecoesEnviadas([
      { nome: " A ", spec: { dataset: "building_permits_active" }, total: 3 },
      { nome: "a", spec: { dataset: "building_permits_active" } },
      { nome: "B", spec: { dataset: "DROP TABLE" } },
      { nome: "C", spec: {} },
    ]);
    assert.deepEqual(enviadas, [{ nome: "A", spec: { dataset: "building_permits_active" }, total: 3, dataVersion: null }]);
  });
});

describe("contagem de uma seleção por eixo comum", () => {
  const permits = { name: "building_permits_active", idColumn: "permit_num", origin: "curated" as const, columnTypes: { permit_num: "VARCHAR", status: "VARCHAR" } };
  const study = { name: "fire_incidents", idColumn: "_rid", origin: "study" as const, columnTypes: { _rid: "BIGINT", ward: "VARCHAR", h3_9: "UBIGINT", period: "DATE", kind: "VARCHAR" } };

  it("fonte curada: eixo pelo núcleo de eventos; parâmetros na ordem do texto", () => {
    const spec = parseTableSpec({ dataset: permits.name, where: { join: "and", items: [{ column: "status", op: "eq", value: "Permit Issued" }] }, ward: "10", from: "2025", to: "2025" }, permits);
    const q = buildAxisCountQuery(spec, permits, "ward");
    assert.match(q.sql, /^WITH ax AS \(SELECT event_id/);
    assert.match(q.sql, /LEFT JOIN ax ON ax\.event_id = CAST\(b\."permit_num" AS VARCHAR\)/);
    assert.match(q.sql, /GROUP BY 1/);
    assert.equal((q.sql.match(/\?/g) ?? []).length, q.params.length);
    // CTE, junção do recorte, ward, início do período, fim do período, valor do filtro
    assert.deepEqual(q.params, ["building_permits_active", "building_permits_active", "10", "2025-01-01", "2025-12-31", "permit issued"]);
    assert.match(buildAxisCountQuery(spec, permits, "month").sql, /strftime\(ax\.t, '%Y-%m'\)/);
    assert.match(buildAxisCountQuery(spec, permits, "h3").sql, /lower\(hex\(ax\.h3_9\)\)/);
  });

  it("fonte automática: eixo da própria view; sem trecho de via", () => {
    const q = buildAxisCountQuery({ dataset: study.name }, study, "h3");
    assert.match(q.sql, /lower\(hex\(b\."h3_9"\)\)/);
    assert.doesNotMatch(q.sql, /WITH ax/);
    assert.throws(() => buildAxisCountQuery({ dataset: study.name }, study, "centreline"), /trecho de via/);
  });

  it("fonte curada sem identificador não cruza", () => {
    assert.throws(() => buildAxisCountQuery({ dataset: "x" }, { name: "x", idColumn: null, origin: "curated", columnTypes: {} }, "ward"), /eixos comuns/);
  });
});

describe("cruzamento das contagens", () => {
  it("interseção primeiro, pelo menor valor; soma nas chaves comuns; sem eixo fora das chaves", () => {
    const a = new Map<string | null, number>([["10", 349], ["01", 91], ["02", 72], [null, 145]]);
    const b = new Map<string | null, number>([["10", 2100], ["01", 900], ["26", 12]]);
    const x = cruzarContagens([a, b], 25);
    assert.deepEqual(x.rows.map((r) => [r.key, r.inAll]), [["10", true], ["01", true], ["02", false], ["26", false]]);
    assert.deepEqual(x.common, { keys: 2, counts: [440, 3000] });
    assert.equal(x.keys, 4);
    assert.deepEqual(x.totals, [{ total: 657, located: 512 }, { total: 3012, located: 3012 }]);
    assert.equal(x.truncated, false);
    assert.equal(cruzarContagens([a, b], 2).truncated, true);
  });

  it("uma seleção só: todas as chaves estão em todas", () => {
    const x = cruzarContagens([new Map([["10", 3], ["01", 5]])], 25);
    assert.deepEqual(x.rows.map((r) => r.key), ["01", "10"]);
    assert.equal(x.common.keys, 2);
  });
});

