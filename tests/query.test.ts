import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DatasetInfo } from "../lib/catalog.ts";
import { NarrationFilter } from "../lib/chat/narration.ts";
import { specFromTool, suggestNext } from "../lib/chat/suggest.ts";
import { categoryColorTokens, choosePresentation, inferRoles, mainMeasure } from "../lib/presentation.ts";
import { adjustments } from "../lib/queries/adjust.ts";
import { entryFromTool, fileName, recorteOfOutput, toCsv, toMarkdown } from "../lib/notebook.ts";
import { mapCellsSql, pointsSql, POINTS_MAX, rankBySql } from "../lib/queries/builders.ts";
import { buildSpecQuery, crossHealthFromRow, SpecError } from "../lib/queries/spec.ts";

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
    assert.equal(placeholders(q.sql), q.params.length);    // saúde do cruzamento: mesma lista de parâmetros, base sem a exigência do par
    assert.ok(q.health);
    assert.equal(placeholders(q.health.sql), q.params.length);
    assert.match(q.health.sql, /bf AS \(SELECT \* FROM base b WHERE b\._t >= CAST/);
    assert.doesNotMatch(q.health.sql.split("bf AS")[1].split("pares AS")[0], /EXISTS/);
    const h = crossHealthFromRow({ a_total: 10, a_localizados: 8, a_com_par: 3, b_total: 5, b_localizados: null, b_com_par: 2, pares_max: 4, pares_mediana: null }, "A", "B");
    assert.deepEqual(h, { a: { title: "A", total: 10, located: 8, matched: 3 }, b: { title: "B", total: 5, located: 0, matched: 2 }, pairsMax: 4, pairsMedian: null });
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
    assert.equal(choosePresentation([{ name: "c", role: "celula" }, m("n")], [{ c: "x", n: 1 }]), "mapa");
    assert.equal(choosePresentation([{ name: "ward", role: "ward" }, m("n")], Array(25).fill({ ward: "01", n: 1 })), "tabela", "contagem bruta por ward não vira mapa");
    assert.equal(
      choosePresentation([{ name: "ward", role: "ward" }, m("n"), { name: "por_km2", role: "medida", normalized: true }], Array(25).fill({ ward: "01", n: 1, por_km2: 2 })),
      "mapa",
    );
    assert.equal(choosePresentation([{ name: "ward", role: "ward" }, m("n")], Array(5).fill({ ward: "01", n: 1 })), "barras");
    assert.equal(mainMeasure([m("n"), { name: "n_area", role: "medida", unit: "rate", normalized: true }])?.name, "n_area", "marca independente do idioma");
    assert.equal(mainMeasure([m("n"), { name: "n_area", role: "medida", unit: "taxa" }])?.name, "n", "rótulo sem marca não conta como taxa");
    assert.equal(choosePresentation([m("n")], []), "tabela");
  });
  it("deduz os papéis das colunas de uma consulta livre", () => {
    const roles = inferRoles(["n", "client_group", "month"], [{ n: "3", client_group: "Bell", month: "2025-01" }]);
    assert.deepEqual(roles.map((r) => `${r.name}:${r.role}`), ["client_group:categoria", "month:tempo", "n:medida"]);
    assert.deepEqual(inferRoles(["ano", "total"], [{ ano: 2024, total: 10 }, { ano: 2025, total: 12 }]).map((r) => r.role), ["tempo", "medida"]);
    const rate = inferRoles(["ward", "n", "cortes_por_km2"], [{ ward: "01", n: 4, cortes_por_km2: 1.5 }]);
    assert.deepEqual(rate.map((r) => [r.name, r.normalized ?? false]), [["ward", false], ["n", false], ["cortes_por_km2", true]]);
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

describe("normalização por área", () => {
  it("divide a primeira medida pelo normalizador do ward e ordena pela taxa", () => {
    const q = buildSpecQuery({ dataset: "cuts", measures: [{ op: "count" }], group_by: ["ward"], normalize: "area_km2" }, cuts, { concepts });
    assert.match(q.sql, /LEFT JOIN normalizers n ON n\.unit_type = 'ward' AND n\.ward = r\."ward"/);
    assert.match(q.sql, /ORDER BY "registros_area_km2" DESC/);
    assert.equal(q.columns.at(-1)?.unit, "taxa");
    assert.equal(placeholders(q.sql), q.params.length);
    assert.throws(() => buildSpecQuery({ dataset: "cuts", measures: [{ op: "count" }], normalize: "area_km2" }, cuts, { concepts }), /normalize exige/);
  });
});

describe("filtro de narração", () => {
  const p = (type: string) => ({ type });
  it("descarta o texto de passos com ferramenta e libera o da resposta", () => {
    const f = new NarrationFilter<{ type: string }>();
    const out = [
      p("start-step"), p("text-start"), p("text-delta"), p("text-end"), p("tool-input-start"), p("tool-call"), p("tool-result"), p("finish-step"),
      p("start-step"), p("text-start"), p("text-delta"), p("text-end"), p("finish-step"), p("finish"),
    ].flatMap((x) => f.push(x)).map((x) => x.type);
    assert.deepEqual(out, [
      "start-step", "tool-input-start", "tool-call", "tool-result", "finish-step",
      "start-step", "text-start", "text-delta", "text-end", "finish-step", "finish",
    ]);
  });
  it("em erro, libera o texto retido de um passo sem ferramenta", () => {
    const f = new NarrationFilter<{ type: string }>();
    const out = [p("start-step"), p("text-delta"), p("error")].flatMap((x) => f.push(x)).map((x) => x.type);
    assert.deepEqual(out, ["start-step", "text-delta", "error"]);
  });
});

describe("sugestões depois das ferramentas prontas", () => {
  const datasets = [cuts, bridges];
  it("série mensal não sugere evolução mensal de novo; ranking por ward não sugere ward", () => {
    const trend = specFromTool("trend_over_time", { dataset: "cuts", metric: "cuts", splitBy: "client_group" }, datasets);
    assert.deepEqual(trend?.group_by, ["mes", "client_group"]);
    const s = suggestNext({ spec: trend }, { datasets: [permits, cuts, bridges], concepts });
    assert.ok(!s.some((x) => x.label === "Evolução mensal"));
    assert.ok(!s.some((x) => x.label === "Por client group"));
    const rank = specFromTool("rank_by", { dataset: "cuts", by: "ward" }, datasets);
    assert.ok(!suggestNext({ spec: rank }, { datasets: [permits, cuts, bridges], concepts }).some((x) => x.label === "Por ward"));
    assert.deepEqual(specFromTool("trend_over_time", { dataset: "bridges" }, datasets)?.group_by, ["ano"]);
    assert.equal(specFromTool("describe_catalog", {}, datasets), undefined);
  });
});

describe("ajustes por clique", () => {
  const base = { dataset: "cuts", measures: [{ op: "count" as const }], group_by: ["client_group"], from: "2025", to: "2025", filters: [{ column: "client_group", op: "ne" as const, value: "Bell" }] };
  it("cada opção muda uma coisa só na ficha", () => {
    const a = adjustments(base, undefined, 2026);
    const by = (label: string) => a.find((x) => x.label === label)?.spec;
    assert.deepEqual([by("Ano anterior (2024)")?.from, by("Ano anterior (2024)")?.to], ["2024", "2024"]);
    assert.deepEqual(by("Ano seguinte (2026)")?.group_by, ["client_group"]);
    assert.equal(by("Todo o período")?.from, undefined);
    assert.deepEqual(by("Por ward")?.group_by, ["ward"]);
    assert.deepEqual(by("Sem o filtro client_group = Bell")?.filters, []);
    assert.ok(!a.some((x) => x.label.startsWith("Ano seguinte (2027")));
    assert.ok(a.length <= 9);
  });
  it("normalização só com ward ou célula; cruzamento inverte o modo", () => {
    assert.equal(adjustments({ ...base, group_by: ["ward"] }).find((x) => x.label === "Por km²")?.spec.normalize, "area_km2");
    assert.ok(!adjustments(base).some((x) => x.label === "Por km²"));
    const c = adjustments({ dataset: "permits", measures: [{ op: "count" }], cross: { dataset: "cuts", by: "endereco" } });
    assert.equal(c.find((x) => x.label === "Só os sem correspondência")?.spec.cross?.mode, "sem");
  });
});

describe("mapa de pontos", () => {
  it("um ponto por registro, categoria entre aspas, valores como parâmetro e teto de pontos", () => {
    const q = pointsSql({ dataset: "bridges", idColumn: "str_id", colorColumn: "condition_class", filter: { column: "str_type", value: "Bridge" }, ward: "10", from: "2024", to: "2025", limit: 999_999 });
    assert.match(q.sql, /DISTINCT ON \(e\.event_id\)/);
    assert.match(q.sql, /CAST\(s\."condition_class" AS VARCHAR\)/);
    assert.match(q.sql, /count\(\*\) OVER \(PARTITION BY category\)/);
    assert.deepEqual(q.params, ["bridges", "10", "2024-01-01", "2025-12-31", "Bridge", POINTS_MAX]);
    assert.equal(placeholders(q.sql), q.params.length);
  });
});

describe("cores por categoria", () => {
  it("com escala, do verde ao vermelho; fora da escala, cor distinta; desconhecido, neutro", () => {
    const t = categoryColorTokens(["Good", "Fair", "Poor", "Closed", "Rehabilitation", "Unknown"], ["Good", "Fair", "Poor", "Closed"]);
    assert.deepEqual(t, {
      Good: "status-good", Fair: "status-warning", Poor: "status-serious", Closed: "status-critical",
      Rehabilitation: "series-7", Unknown: "neutral",
    });
    assert.deepEqual(categoryColorTokens(["Alto", "Baixo"], ["Alto", "Baixo"]), { Alto: "status-good", Baixo: "status-critical" });
  });
  it("sem escala, categóricas em ordem fixa", () => {
    assert.deepEqual(categoryColorTokens(["Bell", "Rogers", "Outros"]), { Bell: "series-1", Rogers: "series-2", Outros: "neutral" });
  });
});

describe("caderno do estudo", () => {
  const meta = { id: "m1:2", at: "12/12/2026 10:00", question: "Cortes por concessionária?", recorte: "Ward 10 · 2025" };

  it("retrato de query_data com colunas, linhas, ressalvas e SQL; recorte lido da saída", () => {
    const out = {
      purpose: "Cortes por concessionária",
      datasetTitle: "Cortes de vala",
      spec: { dataset: "utility_cut_permits", filters: [{ column: "ward", op: "eq", value: "10" }], from: "2025", to: "2025" },
      columns: [{ name: "client_group", label: "Concessionária" }, { name: "registros" }],
      rows: [{ client_group: "Bell", registros: 12 }, { client_group: "=HYPERLINK(x)", registros: 3 }],
      treatments: ["t1"],
      caveats: ["c1"],
      sql: "SELECT 1",
    };
    const e = entryFromTool("query_data", out, meta)!;
    assert.deepEqual(e.columns, ["Concessionária", "registros"]);
    assert.deepEqual(e.rows[0], ["Bell", 12]);
    assert.deepEqual(e.caveats, ["t1", "c1"]);
    assert.equal(e.sql, "SELECT 1");
    assert.deepEqual(recorteOfOutput(out), { ward: "10", from: "2025", to: "2025" });
    assert.equal(entryFromTool("triage_verdict", out, meta), null);
  });

  it("CSV com aspas e sem abrir fórmula; Markdown com tabela, ressalvas e SQL", () => {
    const e = entryFromTool("rank_by", { datasetTitle: "Cortes", metric: "cuts", by: "ward", rows: [{ key: "10", label: "Ward 10, Spadina", value: 5, rate: null }], caveats: ["x"] }, meta)!;
    assert.equal(toCsv(e), 'ward,cuts,taxa\r\n"Ward 10, Spadina",5,\r\n');
    const f = entryFromTool("run_query", { purpose: "p", columns: ["a"], rows: [{ a: "=1+1" }, { a: "x|y" }], sql: "SELECT a" }, meta)!;
    assert.equal(toCsv(f), "a\r\n'=1+1\r\nx|y\r\n");
    const md = toMarkdown([e, f], "agora");
    assert.match(md, /## 1\. Cortes: ranking por ward/);
    assert.match(md, /\| Ward 10, Spadina \| 5 \|  \|/);
    assert.match(md, /x\\\|y/);
    assert.match(md, /- x/);
    assert.match(md, /```sql\nSELECT a\n```/);
  });

  it("corta em 500 linhas guardando o total; nome de arquivo seguro", () => {
    const rows = Array.from({ length: 700 }, (_, i) => ({ cell: `c${i}`, ward: "1", value: i }));
    const e = entryFromTool("show_on_map", { datasetTitle: "Alvarás", metric: "permits", cells: rows }, meta)!;
    assert.equal(e.rows.length, 500);
    assert.equal(e.totalRows, 700);
    assert.equal(fileName("Alvarás: ranking por ward / 2025", "csv"), "alvaras-ranking-por-ward-2025.csv");
  });
});

describe("formato de taxa", () => {
  it("taxa pequena não vira zero; taxa grande com uma casa", async () => {
    const { formatRate } = await import("../components/format.ts");
    assert.equal(formatRate("pt", 0.01834, "address_points"), "0,018 por endereço");
    assert.equal(formatRate("pt", 12.345, "road_km"), "12,3 por km de via");
    assert.equal(formatRate("pt", 0, "area_km2"), "0 por km²");
  });
});

describe("idiomas: consulta estruturada e sugestões", () => {
  it("rótulos e tratamentos no idioma; SQL e nomes de coluna iguais", () => {
    const spec = { dataset: "permits", measures: [{ op: "median" as const, duration: { from: "application_date", to: "issued_date" } }], group_by: ["ano"] };
    const pt = buildSpecQuery(spec, permits, { concepts });
    const en = buildSpecQuery(spec, permits, { concepts, lang: "en" });
    const fr = buildSpecQuery(spec, permits, { concepts, lang: "fr" });
    assert.equal(en.sql, pt.sql);
    assert.deepEqual(en.columns.map((c) => c.name), pt.columns.map((c) => c.name));
    assert.deepEqual(en.columns.map((c) => c.label), ["Year", "median of prazo dias", "Records", "Rows in the calculation"]);
    assert.equal(en.columns[1].unit, "days");
    assert.equal(fr.columns[0].label, "Année");
    assert.ok(en.treatments.some((t) => t.startsWith("Duration from application_date to issued_date")));
  });

  it("erro da consulta: português para o modelo, tradução pela chave", () => {
    try {
      buildSpecQuery({ dataset: "permits", measures: [{ op: "avg", column: "custo" }] }, permits, { concepts });
      assert.fail("deveria recusar");
    } catch (e) {
      assert.ok(e instanceof SpecError);
      assert.match(e.message, /A coluna custo \(medida\) não existe em permits/);
      assert.match(e.in("en"), /^The column custo \(measure\) does not exist in permits/);
      assert.match(e.in("fr"), /^La colonne custo \(mesure\) n'existe pas dans permits/);
    }
  });

  it("sugestões no idioma", () => {
    const catalog = { datasets: [permits, cuts, bridges], concepts };
    const en = suggestNext({ datasets: ["bridges"] }, catalog, "en");
    assert.ok(en.some((s) => s.label === "By ward"));
    const fr = suggestNext({ spec: { dataset: "permits", measures: [{ op: "count" }], cross: { dataset: "cuts", by: "endereco" } } }, catalog, "fr");
    assert.equal(fr[0].label, "Est-ce au-delà du hasard?");
  });
});

describe("seleção de wards num resultado só", () => {
  const ph = (sql: string) => (sql.match(/\?/g) ?? []).length;
  it("mapa de células, pontos e ranking filtram pela lista, sem repetir", () => {
    const m = mapCellsSql({ dataset: "permits", metric: "permits", wards: ["10", "01", "02", "10"] });
    assert.match(m.sql, /n\.ward IN \(\?, \?, \?\)/);
    assert.equal(ph(m.sql), m.params.length);
    assert.deepEqual(m.params.slice(2, 5), ["10", "01", "02"]);
    const p = pointsSql({ dataset: "permits", idColumn: "id", wards: ["10", "01"] });
    assert.match(p.sql, /e\.ward IN \(\?, \?\)/);
    assert.equal(ph(p.sql), p.params.length);
    const r = rankBySql({ dataset: "permits", metric: "permits", by: "ward", wards: ["10", "01", "02"] });
    assert.match(r.sql, /s\.ward IN \(\?, \?, \?\)/);
    assert.equal(ph(r.sql), r.params.length);
    // por dimensão com seleção: sinais no nível de ward
    const d = rankBySql({ dataset: "permits", metric: "permits", by: "dimension", dimension: "work", wards: ["10"] });
    assert.ok(d.params.includes("ward"));
  });
});
