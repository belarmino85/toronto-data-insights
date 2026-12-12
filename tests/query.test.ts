import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DatasetInfo } from "../lib/catalog.ts";
import { suggestNext } from "../lib/chat/suggest.ts";
import { choosePresentation, inferRoles } from "../lib/presentation.ts";
import { buildSpecQuery, SpecError } from "../lib/queries/spec.ts";

const permits = {
  name: "permits", title: "Alvarás de construção", role: "fact", idColumn: "permit_num", strategy: "geo_id_lookup", granularity: "day",
  dimensions: { work: "work" },
  columns: {
    permit_num: { description: "Número do alvará." }, geo_id: { description: "Ponto de endereço." },
    application_date: { description: "Data do pedido." }, issued_date: { description: "Data da emissão." },
    est_const_cost: { description: "Custo em texto." }, est_const_cost_num: { description: "Custo.", unit: "CAD", caveat: "Declarado pelo requerente." },
    work: { description: "Tipo de obra." },
  },
  columnTypes: { permit_num: "VARCHAR", geo_id: "DOUBLE", application_date: "DATE", issued_date: "DATE", est_const_cost: "VARCHAR", est_const_cost_num: "DOUBLE", work: "VARCHAR" },
} as unknown as DatasetInfo;
const cuts = {
  name: "cuts", title: "Cortes de vala", role: "fact", idColumn: "permit_number", strategy: "geo_id_lookup", granularity: "day",
  dimensions: { client_group: "client_group" },
  columns: { permit_number: { description: "Número." }, geo_id: { description: "Ponto." }, client_group: { description: "Concessionária." } },
  columnTypes: { permit_number: "VARCHAR", geo_id: "BIGINT", client_group: "VARCHAR" },
} as unknown as DatasetInfo;
const bridges = {
  name: "bridges", title: "Pontes", role: "fact", idColumn: "str_id", strategy: "point", granularity: "year", dimensions: {},
  columns: { str_id: { description: "Id." }, year_built: { description: "Ano de construção." }, str_type: { description: "Tipo." } },
  columnTypes: { str_id: "VARCHAR", year_built: "VARCHAR", str_type: "VARCHAR" },
} as unknown as DatasetInfo;
const concepts = [{ name: "ponto_de_endereco", columns: [{ dataset: "permits", column: "geo_id", format: "" }, { dataset: "cuts", column: "geo_id", format: "" }] }];
const placeholders = (sql: string) => (sql.match(/\?/g) ?? []).length;

describe("consulta estruturada", () => {
  it("prazo entre datas exclui nulos e negativos e traz a contagem usada", () => {
    const q = buildSpecQuery(
      { dataset: "permits", measures: [{ op: "avg", duration: { from: "application_date", to: "issued_date" } }, { op: "median", duration: { from: "application_date", to: "issued_date" } }] },
      permits, { concepts },
    );
    assert.match(q.sql, /date_diff\('day', CAST\(b\."application_date" AS DATE\), CAST\(b\."issued_date" AS DATE\)\) >= 0/);
    assert.match(q.sql, /AS "linhas_no_calculo"/);
    assert.match(q.sql, /count\(DISTINCT b\."permit_num"\) AS "registros"/);
    assert.ok(q.treatments.some((t) => /prazo negativo/.test(t)));
    assert.deepEqual(q.columns.map((c) => c.name), ["avg_prazo_dias", "median_prazo_dias", "registros", "linhas_no_calculo"]);
    assert.equal(placeholders(q.sql), q.params.length);
  });

  it("filtros, período e agrupamento viram parâmetros, na ordem do SQL", () => {
    const q = buildSpecQuery(
      { dataset: "cuts", measures: [{ op: "count" }, { op: "share" }], group_by: ["client_group"], filters: [{ column: "client_group", op: "ne", value: "Bell" }], from: "2025", to: "2025" },
      cuts, { concepts },
    );
    assert.deepEqual(q.params, ["cuts", "bell", "2025-01-01", "2025-12-31"]);
    assert.equal(placeholders(q.sql), q.params.length);
    assert.match(q.sql, /GROUP BY 1/);
    assert.equal(q.columns[0].role, "categoria");
  });

  it("cruzamento por endereço usa as colunas do conceito, com o período da outra fonte", () => {
    const q = buildSpecQuery(
      { dataset: "permits", measures: [{ op: "count_distinct", column: "geo_id" }], from: "2025", to: "2025", cross: { dataset: "cuts", by: "endereco", from: "2025", to: "2025" } },
      permits, { other: cuts, concepts },
    );
    assert.match(q.sql, /TRY_CAST\(o\."geo_id" AS BIGINT\) = TRY_CAST\(b\."geo_id" AS BIGINT\)/);
    assert.deepEqual(q.params, ["permits", "cuts", "2025-01-01", "2025-12-31", "2025-01-01", "2025-12-31"]);
    assert.equal(placeholders(q.sql), q.params.length);
  });

  it("idade a partir de ano exclui anos implausíveis; série por ano vem ordenada no tempo", () => {
    const q = buildSpecQuery({ dataset: "bridges", measures: [{ op: "avg", age_from_year: "year_built" }], group_by: ["ano"] }, bridges, { concepts });
    assert.match(q.sql, /BETWEEN 1800 AND/);
    assert.match(q.sql, /TRY_CAST\(b\."year_built" AS DOUBLE\)/);
    assert.match(q.sql, /ORDER BY 1/);
    assert.ok(q.timeKey);
  });

  it("recusa coluna inexistente, medida sobre texto e cruzamento sem eixo comum", () => {
    assert.throws(() => buildSpecQuery({ dataset: "permits", measures: [{ op: "avg", column: "custo" }] }, permits, { concepts }), /não existe em permits/);
    assert.throws(() => buildSpecQuery({ dataset: "permits", measures: [{ op: "sum", column: "est_const_cost" }] }, permits, { concepts }), /est_const_cost_num/);
    assert.throws(
      () => buildSpecQuery({ dataset: "bridges", measures: [{ op: "count" }], cross: { dataset: "cuts", by: "endereco" } }, bridges, { other: cuts, concepts }),
      SpecError,
    );
    assert.throws(() => buildSpecQuery({ dataset: "cuts", measures: [{ op: "share" }] }, cuts, { concepts }), /group_by/);
  });

  it("nomes de coluna entram só entre aspas, valores só como parâmetro", () => {
    const evil = `x"; DROP TABLE events; --`;
    assert.throws(() => buildSpecQuery({ dataset: "cuts", measures: [{ op: "count" }], group_by: [evil] }, cuts, { concepts }), SpecError);
    const q = buildSpecQuery({ dataset: "cuts", measures: [{ op: "count" }], filters: [{ column: "client_group", op: "eq", value: evil }] }, cuts, { concepts });
    assert.ok(!q.sql.includes("DROP"));
  });
});

describe("apresentação por regras", () => {
  const m = (name: string) => ({ name, role: "medida" as const });
  it("escolhe número, barras, linha ou tabela", () => {
    assert.equal(choosePresentation([m("media"), m("n")], [{ media: 1, n: 2 }]), "numero");
    assert.equal(choosePresentation([{ name: "g", role: "categoria" }, m("n")], Array(10).fill({ g: "a", n: 1 })), "barras");
    assert.equal(choosePresentation([{ name: "g", role: "categoria" }, m("n")], Array(30).fill({ g: "a", n: 1 })), "tabela");
    assert.equal(choosePresentation([{ name: "mes", role: "tempo" }, m("n")], Array(12).fill({ mes: "2025-01", n: 1 })), "linha");
    assert.equal(
      choosePresentation([{ name: "mes", role: "tempo" }, { name: "g", role: "categoria" }, m("n")], [{ mes: "2025-01", g: "a", n: 1 }, { mes: "2025-02", g: "b", n: 2 }]),
      "linha",
    );
    assert.equal(choosePresentation([{ name: "c", role: "celula" }, m("n")], [{ c: "x", n: 1 }]), "tabela");
    assert.equal(choosePresentation([m("n")], []), "tabela");
  });
  it("deduz os papéis das colunas de uma consulta livre", () => {
    const roles = inferRoles(["n", "client_group", "month"], [{ n: "3", client_group: "Bell", month: "2025-01" }]);
    assert.deepEqual(roles.map((r) => `${r.name}:${r.role}`), ["client_group:categoria", "month:tempo", "n:medida"]);
    assert.deepEqual(inferRoles(["ano", "total"], [{ ano: 2024, total: 10 }, { ano: 2025, total: 12 }]).map((r) => r.role), ["tempo", "medida"]);
  });
});

describe("sugestões em código", () => {
  const catalog = { datasets: [permits, cuts, bridges], concepts };
  it("depois de um cruzamento, propõe o estudo; sem cruzamento, propõe cruzar pelo endereço", () => {
    const crossed = suggestNext({ spec: { dataset: "permits", measures: [{ op: "count" }], cross: { dataset: "cuts", by: "endereco" } } }, catalog);
    assert.equal(crossed[0].label, "Isso passa do acaso?");
    const plain = suggestNext({ spec: { dataset: "permits", measures: [{ op: "count" }], group_by: ["work"] } }, catalog);
    assert.ok(plain.some((s) => s.label.startsWith("Cruzar com cortes")));
    assert.ok(!plain.some((s) => s.label === "Por work"));
    assert.ok(plain.length <= 4 && plain.every((s) => s.label.length <= 60));
  });
  it("sem consulta estruturada usa o dataset da ficha; dataset anual sugere por ano", () => {
    const s = suggestNext({ datasets: ["bridges"] }, catalog);
    assert.ok(s.some((x) => x.label === "Por ano"));
    assert.deepEqual(suggestNext({ datasets: ["nada"] }, catalog), []);
  });
});
