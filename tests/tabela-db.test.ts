// Aba Dados contra o banco real (curadas e uma fonte Study), sem LLM. Executar: npm run test:db
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getCatalog, getCatalogFor, type DatasetInfo } from "../lib/catalog.ts";
import { runReadOnlyQuery } from "../lib/db/connection.ts";
import { getStudyManifest } from "../lib/db/study.ts";
import {
  OPS_BY_KIND,
  buildCsvQuery,
  buildHistogramQuery,
  buildProfileQueries,
  buildRecordQuery,
  buildTableQueries,
  ROW_KEY,
  parseTableSpec,
  tableColumns,
  type Cond,
  type TableSpec,
} from "../lib/queries/tabela.ts";

const run = (q: { sql: string; params: (string | number)[] }, maxRows = 100) => runReadOnlyQuery(q.sql, { params: q.params, maxRows });

/** Um valor real da coluna, para montar condições que existem. */
async function sample(d: DatasetInfo, column: string): Promise<string | null> {
  const r = await runReadOnlyQuery(`SELECT CAST("${column}" AS VARCHAR) AS v FROM "${d.name}" WHERE "${column}" IS NOT NULL LIMIT 1`);
  return (r.rows[0]?.v as string | undefined) ?? null;
}

async function exercise(d: DatasetInfo) {
  const cols = tableColumns(d);
  assert.ok(cols.length > 0, `${d.name} tem colunas mostráveis`);
  assert.ok(!cols.some((c) => c.name.startsWith("_") || c.name === "geometry"), "sem colunas de controle nem geometria");

  const base = parseTableSpec({ dataset: d.name }, d);
  const q = buildTableQueries(base, d);
  const page = await run(q.page);
  const total = Number((await run(q.count, 1)).rows[0].n);
  assert.equal(total, d.rowCount, `${d.name}: contagem sem filtro igual ao catálogo`);
  assert.equal(page.rows.length, Math.min(100, total));
  assert.deepEqual(page.columns, [...cols.map((c) => c.name), ROW_KEY]);
  // a chave da linha abre o registro inteiro, igual à linha da página
  if (page.rows.length) {
    const rec = await run(buildRecordQuery(d, String(page.rows[0][ROW_KEY])), 2);
    assert.equal(rec.rows.length, 1, `${d.name}: chave da linha identifica um registro`);
    assert.equal(rec.rows[0][cols[0].name], page.rows[0][cols[0].name]);
  }

  // ordenação estável: duas páginas seguidas não repetem linha
  const sorted = parseTableSpec({ dataset: d.name, sort: [{ column: cols[0].name, desc: true }], limit: 50 }, d);
  const p1 = await run(buildTableQueries(sorted, d).page);
  const p2 = await run(buildTableQueries({ ...sorted, offset: 50 }, d).page);
  if (total > 100) assert.notDeepEqual(p1.rows[0], p2.rows[0]);

  // cada operador de cada tipo roda no banco
  for (const c of cols) {
    const v = await sample(d, c.name);
    for (const op of OPS_BY_KIND[c.kind]) {
      const value = c.kind === "num" ? Number(v ?? 0) : c.kind === "date" ? (v ?? "2024").slice(0, 7) : c.kind === "bool" ? "true" : (v ?? "x").slice(0, 3);
      const cond: Cond = { column: c.name, op };
      if (op === "in" || op === "not_in") cond.values = [value];
      else if (op === "between") Object.assign(cond, { value, value2: value });
      else if (op !== "empty" && op !== "not_empty") cond.value = value;
      const s = parseTableSpec({ dataset: d.name, where: { join: "or", items: [cond, { join: "and", items: [{ column: c.name, op: "not_empty" }] }] } }, d);
      const n = Number((await run(buildTableQueries(s, d).count, 1)).rows[0].n);
      assert.ok(n >= 0 && n <= total, `${d.name}.${c.name} ${op}`);
    }
    const p = buildProfileQueries(base, d, c.name);
    const stats = (await run(p.stats, 1)).rows[0];
    assert.equal(Number(stats.linhas), total);
    if (p.top) assert.ok((await run(p.top, 8)).rows.length <= 8);
    if (c.kind === "num" && stats.min !== null && Number(stats.max) > Number(stats.min)) {
      const bins = (await run(buildHistogramQuery(base, d, c.name, Number(stats.min), Number(stats.max)), 12)).rows;
      assert.equal(bins.reduce((a, b) => a + Number(b.n), 0), Number(stats.preenchidas), `${d.name}.${c.name}: histograma soma as preenchidas`);
    }
  }

  // igual a um valor existente encontra registros
  const text = cols.find((c) => c.kind === "text");
  if (text) {
    const v = await sample(d, text.name);
    if (v) {
      const s = parseTableSpec({ dataset: d.name, where: { join: "and", items: [{ column: text.name, op: "eq", value: v.toUpperCase() }] } }, d);
      assert.ok(Number((await run(buildTableQueries(s, d).count, 1)).rows[0].n) > 0, "igual ignora maiúsculas");
    }
  }

  // recorte pelos eixos comuns
  if (d.idColumn && d.tMin) {
    const year = d.tMax!.slice(0, 4);
    const s: TableSpec = parseTableSpec({ dataset: d.name, ward: "10", from: year, to: year }, d);
    const n = Number((await run(buildTableQueries(s, d).count, 1)).rows[0].n);
    assert.ok(n < total, `${d.name}: recorte reduz as linhas`);
  }

  // CSV traz texto inteiro e respeita o teto de linhas
  const csv = buildCsvQuery(base, d);
  const r = await run(csv, 10);
  assert.equal(r.rows.length, Math.min(10, total));
}

describe("aba Dados: fontes curadas", () => {
  it("página, contagem, operadores, perfil, recorte e CSV em todas as fontes de fatos", async () => {
    const catalog = await getCatalog();
    const facts = catalog.facts.filter((d) => d.origin !== "study");
    assert.ok(facts.length >= 5);
    for (const d of facts) await exercise(d);
  });
});

describe("aba Dados: fonte Study", () => {
  it("a menor fonte localizada e com data passa pelos mesmos caminhos", async (t) => {
    const catalog = await getCatalog();
    const study = catalog.facts.filter((d) => d.origin === "study");
    if (!study.length) return t.skip("manifesto da camada Study indisponível");
    const small = (await getStudyManifest())
      .filter((e) => study.some((d) => d.name === e.name) && e.locatedBy && e.timeGrain && e.coverage.ward > 0.9)
      .sort((a, b) => a.bytes - b.bytes)[0];
    const c = await getCatalogFor([small.name]);
    await exercise(c.facts.find((d) => d.name === small.name)!);
  });
});
