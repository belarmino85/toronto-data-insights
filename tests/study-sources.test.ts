// Fontes da camada Study carregadas sob demanda (Roadmap, M5), contra o banco curado.
// Executar: npm run test:db   (requer data/toronto.duckdb; o segundo bloco lê o lakehouse no Hugging Face)
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";

import { getCatalog, getCatalogFor } from "../lib/catalog.ts";
import { scopeCatalog } from "../lib/chat/fontes.ts";
import { buildStudyInstance, loadedStudySources, runReadOnlyQuery } from "../lib/db/connection.ts";
import { resolveDbSource } from "../lib/db/source.ts";
import { getStudyManifest } from "../lib/db/study.ts";
import type { StudyEntry } from "../lib/db/study_sql.ts";
import { buildTools } from "../lib/tools/index.ts";

const dir = path.join(os.tmpdir(), `tdi-study-test-${process.pid}`).replaceAll("\\", "/");
const file = `${dir}/sintetica.parquet`;
const entry: StudyEntry = {
  name: "sintetica", file: "study/sintetica.parquet", bytes: 1, rows: 40, locatedBy: "latitude/longitude", timeGrain: "month",
  periodRange: ["2025-01-01", "2025-04-01"], coverage: { h3_9: 0.75, ward: 0.75, period: 1 }, title: "Sintetica", packageId: null,
  builtAt: "2026-12-12T00:00:00Z",
};

describe("banco do estudo com fonte Study sintética", () => {
  let instance: DuckDBInstance;
  let con: DuckDBConnection;
  const q = async (sql: string) => (await con.runAndReadAll(sql)).getRowObjectsJson();

  before(async () => {
    await mkdir(dir, { recursive: true });
    const w = await DuckDBInstance.create(":memory:");
    const wc = await w.connect();
    await wc.run(`COPY (
      SELECT CASE WHEN i % 2 = 0 THEN 'A' ELSE 'B' END AS tipo, '555-0100' AS contact_phone, 'x' AS _source_sha256,
             CASE WHEN i % 4 = 3 THEN NULL ELSE 43.65 END AS lat, CASE WHEN i % 4 = 3 THEN NULL ELSE -79.38 END AS lon,
             CASE WHEN i % 4 = 3 THEN NULL ELSE 617760319860899839::UBIGINT END AS h3_9,
             CASE WHEN i % 4 = 3 THEN NULL ELSE '10' END AS ward,
             DATE '2025-01-01' + INTERVAL (i % 4) MONTH AS period
      FROM range(40) t(i)) TO '${file}' (FORMAT parquet)`);
    wc.closeSync();
    w.closeSync();
    const core = await resolveDbSource();
    ({ instance } = await buildStudyInstance(core.path, [{ entry, path: file }], dir));
    con = await instance.connect();
  });

  after(async () => {
    con?.closeSync();
    instance?.closeSync();
    await rm(dir, { recursive: true, force: true });
  });

  it("view da fonte sem colunas pessoais nem de controle, com identificador de linha", async () => {
    assert.equal(Number((await q("SELECT count(*) AS n FROM sintetica"))[0].n), 40);
    const cols = (await q("DESCRIBE sintetica")).map((r) => String(r.column_name));
    assert.ok(cols.includes("_rid") && cols.includes("tipo") && cols.includes("ward"));
    assert.ok(!cols.includes("contact_phone") && !cols.includes("_source_sha256"));
  });

  it("events e signals: núcleo e fonte Study juntos, no mesmo formato", async () => {
    assert.ok(Number((await q("SELECT count(*) AS n FROM events WHERE dataset = 'utility_cut_permits'"))[0].n) > 1000);
    assert.equal(Number((await q("SELECT count(*) AS n FROM events WHERE dataset = 'sintetica' AND lat IS NOT NULL"))[0].n), 30);
    const ward = await q("SELECT sum(value) AS v FROM signals WHERE dataset = 'sintetica' AND unit_type = 'ward' AND dimension = '_total'");
    assert.equal(Number(ward[0].v), 30);
    const city = await q("SELECT dim_value, sum(value) AS v FROM signals WHERE dataset = 'sintetica' AND unit_type = 'city' AND dimension = 'tipo' GROUP BY 1 ORDER BY 1");
    assert.deepEqual(city.map((r) => [r.dim_value, Number(r.v)]), [["A", 20], ["B", 20]]);
    assert.ok(Number((await q("SELECT count(*) AS n FROM catalog_datasets"))[0].n) >= 8);
  });

  it("travado: nada fora do diretório da camada Study, configuração imutável", async () => {
    await assert.rejects(q("SELECT * FROM read_csv('/etc/passwd')"));
    await assert.rejects(q("SET enable_external_access = true"));
    await assert.rejects(q("SET allowed_directories = ['/']"));
    await assert.rejects(q("ATTACH '/tmp/outro.duckdb' AS o"));
    await assert.rejects(q("INSTALL httpfs"));
  });
});

describe("fonte Study real, pelo catálogo", () => {
  it("carrega a menor fonte Study, consulta e ranqueia por ward com as travas de sempre", async (t) => {
    const catalog = await getCatalog();
    const study = catalog.facts.filter((d) => d.origin === "study");
    if (!study.length) return t.skip("manifesto da camada Study indisponível");
    const manifest = await getStudyManifest();
    const small = manifest
      .filter((e) => study.some((d) => d.name === e.name) && e.locatedBy && e.timeGrain && e.coverage.ward > 0.9)
      .sort((a, b) => a.bytes - b.bytes)[0];
    assert.ok(small, "há fonte Study localizada e com data");
    await getCatalogFor([small.name]);
    assert.deepEqual(loadedStudySources(), [small.name]);
    const info = catalog.facts.find((d) => d.name === small.name)!;
    assert.ok(Object.keys(info.columnTypes).includes("_rid"), "ficha completada com os tipos de coluna");

    const n = await runReadOnlyQuery(`SELECT count(*)::INTEGER AS n FROM "${small.name}"`);
    assert.equal(n.rows[0].n, small.rows);
    // O núcleo segue disponível no banco do estudo.
    assert.ok((await runReadOnlyQuery("SELECT count(*) AS n FROM signals WHERE dataset = 'utility_cut_permits'")).rows.length === 1);

    const tools = buildTools(scopeCatalog(catalog, [small.name]));
    const out = (await (tools.rank_by.execute as unknown as (i: unknown, o: unknown) => Promise<{ rows: { key: string; value: number }[] }>)(
      { dataset: small.name, metric: "registros", by: "ward", normalize: "none", limit: 25 },
      { toolCallId: "t", messages: [] },
    ));
    assert.ok(out.rows.length > 0 && out.rows.every((r) => /^\d{2}$/.test(r.key)), "ranking por ward de 25");

    for (const sql of [
      `COPY (SELECT 1) TO '/tmp/x.csv'`,
      `CREATE TABLE x AS SELECT 1`,
      `SET enable_external_access = true`,
      `SELECT * FROM read_csv('/etc/passwd')`,
    ]) await assert.rejects(runReadOnlyQuery(sql), sql);
  });
});
