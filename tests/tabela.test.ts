// Tabela de dados brutos (aba Dados): validação da ficha, filtro avançado e SQL parametrizado.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildCsvQuery,
  buildHistogramQuery,
  buildProfileQueries,
  buildRecordQuery,
  buildTableQueries,
  countConds,
  descreveFiltro,
  kindOf,
  parseTableSpec,
  tableColumns,
  type TableDs,
} from "../lib/queries/tabela.ts";

const curated: TableDs = {
  name: "cortes",
  idColumn: "permit_id",
  origin: "curated",
  columnTypes: {
    permit_id: "VARCHAR",
    utility: "VARCHAR",
    length_m: "DOUBLE",
    issued: "DATE",
    year_built: "BIGINT",
    h3_9: "UBIGINT",
    active: "BOOLEAN",
    geometry: "GEOMETRY",
    _interno: "VARCHAR",
    tags: "VARCHAR[]",
  },
};
const study: TableDs = { name: "fogo", idColumn: "_rid", origin: "study", columnTypes: { _rid: "BIGINT", tipo: "VARCHAR", ward: "VARCHAR", period: "DATE" } };

const spec = (p: Record<string, unknown> = {}) => parseTableSpec({ dataset: "cortes", ...p }, curated);

describe("tabela: colunas", () => {
  it("mostra só tipos simples, sem controle, geometria ou listas", () => {
    assert.deepEqual(
      tableColumns(curated).map((c) => c.name),
      ["permit_id", "utility", "length_m", "issued", "year_built", "h3_9", "active"],
    );
  });
  it("classifica tipos", () => {
    assert.equal(kindOf("h3_9", "UBIGINT"), "h3");
    assert.equal(kindOf("x", "DECIMAL(10,2)"), "num");
    assert.equal(kindOf("d", "TIMESTAMP"), "date");
    assert.equal(kindOf("b", "BOOLEAN"), "bool");
    assert.equal(kindOf("t", "VARCHAR"), "text");
  });
});

describe("tabela: validação da ficha", () => {
  it("aceita grupos E/OU aninhados e conta condições", () => {
    const s = spec({
      where: { join: "and", items: [{ column: "utility", op: "contains", value: "gas" }, { join: "or", items: [{ column: "length_m", op: "gt", value: 50 }, { column: "issued", op: "empty" }] }] },
    });
    assert.equal(countConds(s.where), 3);
  });
  it("recusa coluna fora do catálogo, inclusive de controle e geometria", () => {
    assert.throws(() => spec({ columns: ["senha"] }), /Coluna desconhecida/);
    assert.throws(() => spec({ sort: [{ column: "_interno" }] }), /Coluna desconhecida/);
    assert.throws(() => spec({ where: { join: "and", items: [{ column: "geometry", op: "empty" }] } }), /Coluna desconhecida/);
  });
  it("recusa operador que não serve ao tipo", () => {
    assert.throws(() => spec({ where: { join: "and", items: [{ column: "length_m", op: "contains", value: "1" }] } }), /não se aplica/);
  });
  it("exige valores conforme o operador", () => {
    assert.throws(() => spec({ where: { join: "and", items: [{ column: "utility", op: "eq" }] } }), /precisa de um valor/);
    assert.throws(() => spec({ where: { join: "and", items: [{ column: "length_m", op: "between", value: 1 }] } }), /dois valores/);
    assert.throws(() => spec({ where: { join: "and", items: [{ column: "utility", op: "in", values: [] }] } }), /1 a 100/);
  });
  it("limita profundidade, condições, ordenação e página", () => {
    const deep = { join: "and", items: [{ join: "or", items: [{ join: "and", items: [{ join: "or", items: [{ column: "utility", op: "empty" }] }] }] }] };
    assert.throws(() => spec({ where: deep }), /níveis/);
    const many = { join: "and", items: Array.from({ length: 31 }, () => ({ column: "utility", op: "empty" })) };
    assert.throws(() => spec({ where: many }), /30 condições/);
    assert.throws(() => spec({ sort: [{ column: "utility" }, { column: "issued" }, { column: "length_m" }, { column: "active" }] }), /até 3/);
    assert.throws(() => spec({ offset: 100_001 }), /filtre/);
    assert.throws(() => spec({ limit: 500 }), /página/);
  });
  it("recusa ficha de outra fonte e recorte malformado", () => {
    assert.throws(() => parseTableSpec({ dataset: "outra" }, curated), /desta fonte/);
    assert.throws(() => spec({ ward: "1; DROP" }), /Ward/);
    assert.throws(() => spec({ from: "ontem" }), /Data inválida/);
  });
});

describe("tabela: SQL", () => {
  it("valores sempre como parâmetros, colunas entre aspas", () => {
    const evil = `x'); DROP TABLE t; --`;
    const q = buildTableQueries(spec({ where: { join: "and", items: [{ column: "utility", op: "eq", value: evil }] } }), curated);
    assert.ok(!q.page.sql.includes("DROP"));
    assert.deepEqual(q.page.params, [evil.toLowerCase()]);
    assert.match(q.page.sql, /b\."utility"/);
  });
  it("grupos viram parênteses com AND/OR", () => {
    const q = buildTableQueries(
      spec({ where: { join: "or", items: [{ column: "utility", op: "starts_with", value: "Bell" }, { join: "and", items: [{ column: "length_m", op: "between", value: 90, value2: 10 }, { column: "active", op: "not_empty" }] }] } }),
      curated,
    );
    assert.match(q.page.sql, /\(starts_with\(lower\(CAST\(b\."utility" AS VARCHAR\)\), \?\) OR \(b\."length_m" BETWEEN \? AND \? AND b\."active" IS NOT NULL\)\)/);
    assert.deepEqual(q.page.params, ["bell", 10, 90]);
  });
  it("datas usam início e fim do período", () => {
    const q = buildTableQueries(spec({ where: { join: "and", items: [{ column: "issued", op: "between", value: "2024", value2: "2025-02" }, { column: "issued", op: "gt", value: "2023" }] } }), curated);
    assert.deepEqual(q.page.params, ["2024-01-01", "2025-02-28", "2023-12-31"]);
  });
  it("número inválido em coluna numérica explica o erro", () => {
    assert.throws(() => buildTableQueries(spec({ where: { join: "and", items: [{ column: "length_m", op: "gt", value: "abc" }] } }), curated), /não é número/);
  });
  it("ordenação estável, texto cortado na grade e inteiro no CSV", () => {
    const s = spec({ sort: [{ column: "length_m", desc: true }], offset: 200 });
    const q = buildTableQueries(s, curated);
    assert.match(q.page.sql, /ORDER BY b\."length_m" DESC NULLS LAST, b\._ordem\nLIMIT 100 OFFSET 200/);
    assert.match(q.page.sql, /CAST\(b\._ordem AS VARCHAR\) AS "__linha"/);
    assert.match(q.page.sql, /left\(CAST\(b\."utility" AS VARCHAR\), 300\)/);
    assert.match(q.page.sql, /lower\(hex\(b\."h3_9"\)\)/);
    const csv = buildCsvQuery(s, curated);
    assert.doesNotMatch(csv.sql, /left\(/);
    assert.doesNotMatch(csv.sql, /LIMIT/);
  });
  it("recorte: curadas pelo núcleo de eventos, automáticas pelas colunas da view", () => {
    const c = buildTableQueries(spec({ ward: "10", from: "2025" }), curated);
    assert.match(c.page.sql, /FROM events WHERE dataset = \?/);
    assert.deepEqual(c.page.params, ["cortes", "10", "2025-01-01"]);
    const sem = buildTableQueries(spec(), curated);
    assert.doesNotMatch(sem.page.sql, /events/);
    const s = buildTableQueries(parseTableSpec({ dataset: "fogo", ward: "04", to: "2024" }, study), study);
    assert.match(s.page.sql, /b\."ward" = \?/);
    assert.match(s.page.sql, /CAST\(b\."period" AS DATE\) <= CAST\(\? AS DATE\)/);
    assert.match(s.page.sql, /ORDER BY b\."_rid"/);
    assert.deepEqual(s.count.params, ["04", "2024-12-31"]);
  });
  it("fonte fora dos eixos recusa recorte", () => {
    assert.throws(() => buildTableQueries(spec({ ward: "10" }), { ...curated, idColumn: null }), /eixos comuns/);
  });
  it("perfil por tipo e histograma com limites numéricos", () => {
    const n = buildProfileQueries(spec(), curated, "length_m");
    assert.match(n.stats.sql, /quantile_cont/);
    assert.equal(n.top, null);
    const t = buildProfileQueries(spec(), curated, "utility");
    assert.match(t.top!.sql, /GROUP BY 1 ORDER BY n DESC/);
    const y = buildProfileQueries(spec(), curated, "year_built");
    assert.ok(y.top, "anos também mostram os valores mais comuns");
    assert.match(buildHistogramQuery(spec(), curated, "length_m", 0, 120).sql, /floor\(\(CAST\(b\."length_m" AS DOUBLE\) - \(0\)\) \/ \(10\)\)/);
    assert.throws(() => buildHistogramQuery(spec(), curated, "length_m", NaN, 1), /inválida/);
  });
  it("registro inteiro pela chave da linha, só com dígitos", () => {
    const c = buildRecordQuery(curated, "41");
    assert.match(c.sql, /b\._ordem = CAST\(\? AS BIGINT\)/);
    assert.doesNotMatch(c.sql, /left\(/);
    assert.deepEqual(c.params, ["41"]);
    assert.match(buildRecordQuery(study, "7").sql, /b\."_rid" = CAST/);
    assert.throws(() => buildRecordQuery(curated, "1 OR 1=1"), /inválido/);
  });
  it("descreve o filtro em texto", () => {
    const g = spec({ where: { join: "and", items: [{ column: "utility", op: "contains", value: "gas" }, { join: "or", items: [{ column: "length_m", op: "gt", value: 50 }, { column: "issued", op: "empty" }] }] } }).where;
    assert.equal(descreveFiltro(g), 'utility contém "gas" E (length_m maior que 50 OU issued está vazio)');
    assert.equal(descreveFiltro(undefined), "");
  });
});
