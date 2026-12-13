import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { catalogForModel } from "../lib/tools/catalog_model.ts";
import type { DescribeCatalogOutput } from "../lib/tools/describe_catalog.ts";

const dataset = (columns: DescribeCatalogOutput["datasets"][number]["columns"]): DescribeCatalogOutput["datasets"][number] => ({
  name: "utility_cut_permits",
  title: "Cortes de vala",
  description: "x".repeat(600),
  period: "2018-01 a 2026-11",
  spatialCoverage: 0.9,
  location: "endereço",
  metrics: { cuts: "cortes" },
  dimensions: { utility: Array.from({ length: 15 }, (_, i) => `Empresa ${i}`) },
  attributes: ["street"],
  columnCoverage: { utility: 0.98, street: 0.3 },
  columns,
  caveats: ["a", "b", "c", "d", "e"],
  refresh: "diária",
  role: "fact",
});

const output = (columns: DescribeCatalogOutput["datasets"][number]["columns"]): DescribeCatalogOutput => ({
  datasets: [dataset(columns)],
  concepts: [],
  coreTables: [{ table: "signals", comment: "sinais por unidade e mês", columns: [{ name: "unit_type", type: "VARCHAR", comment: "tipo" }] }],
});

describe("catálogo para o modelo", () => {
  it("resumo: corta valores, descrição e ressalvas e omite as tabelas do núcleo", () => {
    const full = output(null);
    const compact = catalogForModel(full);
    const d = compact.datasets[0];
    assert.equal(d.dimensions[0], "utility: Empresa 0, Empresa 1, Empresa 2, Empresa 3, Empresa 4, Empresa 5, Empresa 6, Empresa 7 (+7)");
    assert.ok(d.description.length <= 240);
    assert.equal(d.caveats.length, 4);
    assert.deepEqual(d.lowCoverage, ["street 30%"]);
    assert.equal(typeof compact.coreTables, "string");
    assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length * 0.6, "bem menor que a saída completa");
  });

  it("colunas: dicionário em linhas e tabelas do núcleo numa linha cada", () => {
    const compact = catalogForModel(output([{ name: "utility", description: "Empresa", filled: 0.98, values: { E: "Enbridge" }, caveat: "nomes variam" }]));
    assert.deepEqual(compact.datasets[0].columns, ["utility | Empresa |  | 98% | E=Enbridge | nomes variam"]);
    assert.deepEqual(compact.coreTables, ["signals -- sinais por unidade e mês: unit_type VARCHAR"]);
  });
});
