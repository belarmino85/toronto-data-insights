// Ferramentas do agente contra o banco real, sem LLM. Executar: npm run test:db
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { getCatalog, type Catalog } from "../lib/catalog.ts";
import { runReadOnlyQuery } from "../lib/db/connection.ts";
import { drilldownSql, periodEnd } from "../lib/queries/builders.ts";
import { scopeCatalog } from "../lib/chat/fontes.ts";
import { buildTools } from "../lib/tools/index.ts";
import { shiftYears } from "../lib/tools/kpi_summary.ts";

let catalog: Catalog;
let tools: ReturnType<typeof buildTools>;
const opts = { toolCallId: "t", messages: [] } as never;

// execute é opcional no tipo do AI SDK; aqui sempre existe.
async function run<T>(t: { execute?: unknown }, input: unknown): Promise<T> {
  return (await (t.execute as (i: unknown, o: unknown) => Promise<T>)(input, opts)) as T;
}

before(async () => {
  // O chat sem fontes escolhidas vê só as curadas; as da camada Study têm testes próprios.
  catalog = scopeCatalog(await getCatalog(), null);
  tools = buildTools(catalog);
});

describe("catálogo", () => {
  it("lista os 5 datasets de fatos e os 25 wards", () => {
    assert.deepEqual(
      catalog.facts.map((d) => d.name),
      ["bridge_structures", "building_permits_active", "capital_projects", "road_resurfacing", "utility_cut_permits"],
    );
    assert.equal(catalog.wards.length, 25);
  });
});

describe("ferramentas", () => {
  it("rank_by por ward normalizado por km de via", async () => {
    const out = await run<{ rows: { key: string; rate: number | null }[] }>(tools.rank_by, {
      dataset: "utility_cut_permits", metric: "cuts", by: "ward", normalize: "road_km", from: "2025", to: "2025-12", limit: 5,
    });
    assert.equal(out.rows.length, 5);
    assert.ok(out.rows.every((r) => r.rate !== null && r.rate > 0));
    assert.ok(out.rows[0].rate! >= out.rows[4].rate!);
  });

  it("fim de período é inclusivo: \"2025\" equivale a 2025-01 a 2025-12", async () => {
    assert.equal(periodEnd("2025"), "2025-12-31");
    assert.equal(periodEnd("2024-02"), "2024-02-29");
    assert.equal(periodEnd("2025-06-15"), "2025-06-15");
    type Out = { rows: { key: string; value: number }[] };
    const base = { dataset: "utility_cut_permits", metric: "cuts", by: "ward", limit: 3 };
    const year = await run<Out>(tools.rank_by, { ...base, from: "2025", to: "2025" });
    const months = await run<Out>(tools.rank_by, { ...base, from: "2025-01", to: "2025-12" });
    assert.deepEqual(year.rows, months.rows);
    type Kpi = { value: number; previous: { to: string; value: number } | null };
    const feb = { dataset: "utility_cut_permits", metric: "cuts" };
    assert.equal(shiftYears("2025-02-28", -1), "2024-02-29");
    assert.equal(shiftYears("2024-02-29", -1), "2023-02-28");
    assert.equal(shiftYears("2025-03-15", -1), "2024-03-15");
    const y2025 = await run<Kpi>(tools.kpi_summary, { ...feb, from: "2025", to: "2025" });
    const y2024 = await run<Kpi>(tools.kpi_summary, { ...feb, from: "2024", to: "2024" });
    assert.equal(y2025.previous?.to, "2024-12-31");
    assert.equal(y2025.previous?.value, y2024.value);
  });

  it("rank_by com valor de dimensão inexistente devolve os valores válidos", async () => {
    await assert.rejects(
      run(tools.rank_by, {
        dataset: "utility_cut_permits", metric: "cuts", by: "ward", filter: { dimension: "client_group", value: "Enbridge" },
      }),
      /Valores existentes: .*Enbridge Gas/,
    );
  });

  it("rank_by recusa métrica de outro dataset", async () => {
    await assert.rejects(run(tools.rank_by, { dataset: "bridge_structures", metric: "cuts", by: "ward" }), /não existe/);
  });

  it("trend_over_time mensal e separado por dimensão", async () => {
    const out = await run<{ grain: string; points: { series: string }[] }>(tools.trend_over_time, {
      dataset: "utility_cut_permits", metric: "cuts", splitBy: "client_group", topSeries: 3, from: "2025-01", to: "2025-06",
    });
    assert.equal(out.grain, "month");
    assert.equal(new Set(out.points.map((p) => p.series)).size, 3);
  });

  it("kpi_summary compara com o ano anterior", async () => {
    const out = await run<{ value: number; previous: unknown; topWard: unknown }>(tools.kpi_summary, {
      dataset: "building_permits_active", metric: "permits", from: "2025", to: "2025-12",
    });
    assert.ok(out.value > 0);
    assert.ok(out.previous);
    assert.ok(out.topWard);
  });

  it("show_on_map devolve células H3 em texto", async () => {
    const out = await run<{ cells: { cell: string }[] }>(tools.show_on_map, {
      dataset: "utility_cut_permits", metric: "cuts", from: "2025",
    });
    assert.ok(out.cells.length > 100);
    assert.match(out.cells[0].cell, /^89[0-9a-f]{13}$/);
  });

  it("show_on_map recusa dataset sem localização", async () => {
    await assert.rejects(run(tools.show_on_map, { dataset: "capital_projects", metric: "projects" }), /não tem localização/);
  });

  it("describe_catalog traz valores de dimensão e comentários do núcleo", async () => {
    const out = await run<{ datasets: { dimensions: Record<string, string[]> }[]; coreTables: { table: string; comment: string | null }[] }>(
      tools.describe_catalog, { datasets: ["utility_cut_permits"] },
    );
    assert.ok(out.datasets[0].dimensions.client_group.includes("Enbridge Gas"));
    assert.ok(out.coreTables.find((t) => t.table === "signals")?.comment);
  });

  it("describe_catalog com detail = colunas traz o dicionário, o preenchimento e os conceitos", async () => {
    const out = await run<{
      datasets: { name: string; columns: { name: string; description: string; filled: number | null }[] | null }[];
      concepts: { name: string; columns: { dataset: string }[] }[];
    }>(tools.describe_catalog, { datasets: ["building_permits_active", "address_points"], detail: "colunas" });
    const permits = out.datasets.find((d) => d.name === "building_permits_active")!;
    const issued = permits.columns!.find((c) => c.name === "issued_date")!;
    assert.ok(issued.description.length > 10);
    assert.ok(issued.filled! > 0.8 && issued.filled! < 1);
    assert.equal(permits.columns!.find((c) => c.name === "completed_date")!.filled, 0);
    assert.ok(out.datasets.find((d) => d.name === "address_points")!.columns!.length > 0, "referências também");
    const point = out.concepts.find((c) => c.name === "ponto_de_endereco")!;
    assert.ok(point.columns.some((c) => c.dataset === "building_permits_active"));
    const summary = await run<{ datasets: { columns: unknown }[]; concepts: unknown[] }>(tools.describe_catalog, {});
    assert.ok(summary.datasets.every((d) => d.columns === null) && summary.concepts.length === 0, "resumo continua enxuto");
  });

  it("tempo de espera do alvará sai de run_query sobre as colunas documentadas", async () => {
    const out = await run<{ rows: { n: number; media: number; mediana: number }[] }>(tools.run_query, {
      purpose: "tempo de espera",
      sql: `SELECT count(*) AS n, avg(datediff('day', application_date, issued_date)) AS media,
                   median(datediff('day', application_date, issued_date)) AS mediana
            FROM building_permits_active WHERE issued_date >= application_date`,
    });
    assert.ok(Number(out.rows[0].n) > 100_000);
    assert.ok(Number(out.rows[0].mediana) < Number(out.rows[0].media));
  });

  it("query_data: prazo do alvará com média, mediana e contagem, sem conferência", async () => {
    type Out = { rows: Record<string, number>[]; form: string; treatments: string[]; cached: boolean };
    const input = {
      purpose: "tempo de espera",
      dataset: "building_permits_active",
      measures: [{ op: "avg", duration: { from: "application_date", to: "issued_date" } }, { op: "median", duration: { from: "application_date", to: "issued_date" } }],
    };
    const out = await run<Out>(tools.query_data, input);
    const r = out.rows[0];
    assert.ok(Number(r.registros) > 100_000);
    assert.ok(Number(r.median_prazo_dias) < Number(r.avg_prazo_dias));
    assert.ok(Number(r.avg_prazo_dias) > 50 && Number(r.avg_prazo_dias) < 200);
    assert.equal(out.form, "numero");
    assert.ok(out.treatments.some((t) => /prazo negativo/.test(t)));
    assert.equal((await run<Out>(tools.query_data, input)).cached, true);
  });

  it("query_data: endereços com alvará e corte de vala em 2025 (cruzamento por endereço)", async () => {
    type Side = { total: number; located: number; matched: number };
    const out = await run<{ rows: Record<string, number>[]; crossHealth?: { a: Side; b: Side; pairsMax: number | null } }>(tools.query_data, {
      purpose: "endereços nas duas fontes",
      dataset: "building_permits_active",
      measures: [{ op: "count_distinct", column: "geo_id" }],
      from: "2025", to: "2025",
      cross: { dataset: "utility_cut_permits", by: "endereco", from: "2025", to: "2025" },
    });
    const n = Number(out.rows[0].distintos_geo_id);
    assert.ok(n > 1_000 && n < 2_000, `obtido ${n}`);
    // Saúde do cruzamento (P1-04): com par <= localizados <= total, nos dois lados.
    const h = out.crossHealth;
    assert.ok(h, "cruzamento sem saúde");
    for (const side of [h.a, h.b]) {
      assert.ok(side.total > 0 && side.located <= side.total && side.matched <= side.located, JSON.stringify(side));
    }
    assert.ok(h.a.matched >= n, "alvarás com par cobrem os endereços contados");
    assert.ok((h.pairsMax ?? 0) >= 1);
  });

  it("query_data: cortes por concessionária em 2025 saem em barras; filtro errado devolve valores válidos", async () => {
    const out = await run<{ rows: unknown[]; form: string }>(tools.query_data, {
      purpose: "cortes por concessionária", dataset: "utility_cut_permits", measures: [{ op: "count" }], group_by: ["client_group"], from: "2025", to: "2025",
    });
    assert.ok(out.rows.length > 3 && out.rows.length <= 15);
    assert.equal(out.form, "barras");
    await assert.rejects(
      run(tools.query_data, { purpose: "x", dataset: "utility_cut_permits", measures: [{ op: "count" }], filters: [{ column: "client_group", op: "eq", value: "Enbridge" }] }),
      /Valores existentes: .*Enbridge Gas/,
    );
  });

  it("query_data: idade média das pontes exclui anos implausíveis", async () => {
    const out = await run<{ rows: Record<string, number>[] }>(tools.query_data, {
      purpose: "idade", dataset: "bridge_structures", measures: [{ op: "avg", age_from_year: "year_built" }], group_by: ["str_type"],
    });
    for (const r of out.rows) assert.ok(Number(r.avg_idade_anos) < 230, JSON.stringify(r));
  });

  it("query_data: cortes por ward normalizados por km² saem em mapa", async () => {
    const out = await run<{ rows: Record<string, number>[]; form: string; columns: { name: string }[] }>(tools.query_data, {
      purpose: "cortes por ward por km²", dataset: "utility_cut_permits", measures: [{ op: "count" }], group_by: ["ward"], normalize: "area_km2", from: "2025", to: "2025",
    });
    assert.equal(out.rows.length, 25);
    assert.equal(out.form, "mapa");
    const rates = out.rows.map((r) => Number(r.registros_area_km2));
    assert.ok(rates.every((v) => v > 0));
    assert.deepEqual(rates, [...rates].sort((x, y) => y - x));
  });

  it("células de cada ward para o mapa por ward", async () => {
    const { rows } = await runReadOnlyQuery(
      "SELECT count(DISTINCT ward) AS wards, count(*) AS cells FROM normalizers WHERE unit_type = 'h3_9' AND ward IS NOT NULL",
    );
    assert.equal(Number(rows[0].wards), 25);
    assert.ok(Number(rows[0].cells) > 1_000);
  });

  it("show_points: cada ponte no mapa, colorida pela condição", async () => {
    type Out = { points: { lat: number; lon: number; category: string }[]; scale?: string[]; categories: { name: string; count: number }[]; total: number; truncated: boolean };
    const out = await run<Out>(tools.show_points, { dataset: "bridge_structures", color_by: "condition_class" });
    assert.ok(out.total > 1_000 && !out.truncated, `total ${out.total}`);
    assert.equal(out.points.length, out.total);
    assert.ok(out.points.every((p) => p.lat > 43.5 && p.lat < 43.9 && p.lon > -79.7 && p.lon < -79.1));
    assert.ok(out.categories.some((c) => c.name === "Good"));
    assert.equal(out.categories.reduce((s, c) => s + c.count, 0), out.total);
    assert.ok(out.categories.length <= 8);
    assert.deepEqual(out.categories.slice(0, 4).map((c) => c.name), ["Good", "Fair", "Poor", "Closed"]);
  });

  it("show_points: fonte grande é cortada no teto e avisa", async () => {
    const out = await run<{ points: unknown[]; total: number; truncated: boolean }>(tools.show_points, { dataset: "utility_cut_permits", color_by: "client_group" });
    assert.ok(out.truncated);
    assert.equal(out.points.length, 5000);
  });

  it("fontes do estudo: as ferramentas só aceitam as escolhidas e os eixos", async () => {
    const scoped = buildTools(scopeCatalog(catalog, ["bridge_structures"]));
    const schema = (scoped.rank_by as unknown as { inputSchema: { safeParse: (v: unknown) => { success: boolean } } }).inputSchema;
    assert.equal(schema.safeParse({ dataset: "utility_cut_permits", metric: "cuts", by: "ward" }).success, false);
    const out = await run<{ total: number }>(scoped.show_points, { dataset: "bridge_structures", color_by: "condition_class" });
    assert.ok(out.total > 1_000);
    assert.ok(catalog.facts.every((d) => d.keywords.length > 0), "todo fato tem keywords no manifesto");
  });

  it("run_query executa SELECT e recusa escrita", async () => {
    const ok = await run<{ rows: unknown[] }>(tools.run_query, { purpose: "teste", sql: "SELECT count(*) AS n FROM events" });
    assert.equal(ok.rows.length, 1);
    await assert.rejects(run(tools.run_query, { purpose: "x", sql: "DELETE FROM events" }));
  });
});

describe("drilldown", () => {
  it("lista registros de uma célula, também para linhas", async () => {
    const cell = await runReadOnlyQuery(
      "SELECT lower(hex(h3_9)) AS c FROM event_cells WHERE dataset = 'road_resurfacing' LIMIT 1",
    );
    const info = catalog.facts.find((d) => d.name === "road_resurfacing")!;
    const q = drilldownSql({
      dataset: info.name, idColumn: info.idColumn!, dimensionColumns: info.dimensions, line: true, cell: String(cell.rows[0].c),
    });
    const result = await runReadOnlyQuery(q.sql, { params: q.params });
    assert.ok(result.rows.length >= 1);
    assert.ok("status" in result.rows[0]);
  });

  it("recusa célula malformada", () => {
    assert.throws(() => drilldownSql({ dataset: "x", idColumn: "id", dimensionColumns: {}, line: false, cell: "1; DROP" }));
  });
});
