// Artefatos do estudo (M3): ficha válida a cada escolha, recorte, formas e leitura do navegador.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  artifactFromResult,
  autoTitle,
  defaultSpec,
  editSpec,
  effectiveForm,
  filtersFromTable,
  formsFor,
  measureChoice,
  measureFromChoice,
  parseArtifacts,
  specToRun,
  type Artifact,
} from "../lib/study/artifact.ts";

const cols = { dataset: "cuts", located: true, timed: true, numeric: [{ name: "length_m", label: "length_m" }], categories: [{ name: "utility", label: "utility" }] };
const art = (p: Partial<Artifact> = {}): Artifact => ({ id: "a1", title: "t", spec: defaultSpec("cuts", cols), form: "auto", followRecorte: true, createdAt: "", ...p });

describe("artefatos: ficha", () => {
  it("ficha inicial agrupa por ward, ou por ano sem local, ou nada", () => {
    assert.deepEqual(defaultSpec("x", { located: true, timed: true }).group_by, ["ward"]);
    assert.deepEqual(defaultSpec("x", { located: false, timed: true }).group_by, ["ano"]);
    assert.deepEqual(defaultSpec("x", { located: false, timed: false }).group_by, []);
  });

  it("cada mudança mantém a ficha válida", () => {
    let s = editSpec(defaultSpec("cuts", cols), { normalize: "area_km2" }, cols);
    assert.equal(s.normalize, "area_km2");
    s = editSpec(s, { group: "mes" }, cols);
    assert.equal(s.normalize, undefined, "normalização só com ward ou célula");
    s = editSpec(s, { measure: "share" }, cols);
    assert.deepEqual(s.measures, [{ op: "share" }]);
    s = editSpec(s, { group: "" }, cols);
    assert.deepEqual(s.measures, [{ op: "count" }], "% exige agrupamento");
    assert.equal(s.group_by, undefined);
    const semLocal = { ...cols, located: false };
    assert.equal(editSpec(defaultSpec("cuts", cols), { group: "celula_h3" }, semLocal).group_by, undefined);
  });

  it("medida: escolha e ficha vão e voltam", () => {
    assert.deepEqual(measureFromChoice("avg:length_m"), { op: "avg", column: "length_m" });
    assert.equal(measureChoice({ op: "avg", column: "length_m" }), "avg:length_m");
    assert.equal(measureChoice({ op: "count" }), "count");
    assert.equal(measureChoice({ op: "share" }), "share");
  });

  it("título automático diz medida, agrupamento, normalização e fonte", () => {
    const s = editSpec(editSpec(defaultSpec("cuts", cols), { measure: "sum:length_m" }, cols), { normalize: "road_km" }, cols);
    assert.equal(autoTitle("Cortes de vala", s, cols), "Soma de length_m por ward por km de via · Cortes de vala");
  });
});

describe("artefatos: recorte", () => {
  it("segue o recorte do topo: ward vira filtro e período entra na ficha", () => {
    const s = specToRun(art(), { ward: "10", from: "2025", to: "2025" }, cols);
    assert.deepEqual(s.filters, [{ column: "ward", op: "eq", value: "10" }]);
    assert.equal(s.from, "2025");
    assert.equal(specToRun(art({ followRecorte: false }), { ward: "10" }, cols).filters, undefined);
    assert.equal(specToRun(art(), { ward: "10" }, { located: false, timed: false }).filters, undefined, "fonte sem local ignora a região");
  });

  it("resultado do chat vira artefato sem o recorte que as ferramentas aplicaram", () => {
    const spec = { dataset: "cuts", purpose: "p", measures: [{ op: "count" as const }], group_by: ["ward"], from: "2025", to: "2025", filters: [{ column: "ward", op: "eq" as const, value: "10" }, { column: "utility", op: "eq" as const, value: "Bell" }] };
    const a = artifactFromResult("x", "Cortes", spec, { ward: "10", from: "2025", to: "2025" }, "agora");
    assert.equal(a.followRecorte, true);
    assert.deepEqual(a.spec.filters, [{ column: "utility", op: "eq", value: "Bell" }]);
    assert.equal(a.spec.from, undefined);
    assert.ok(!("purpose" in a.spec));
    const own = artifactFromResult("y", "Cortes", { ...spec, from: "2024", to: "2024" }, { ward: "10", from: "2025", to: "2025" }, "agora");
    assert.equal(own.followRecorte, false, "período próprio do resultado fica com o artefato");
    assert.equal(own.spec.from, "2024");
  });
});

describe("artefatos: formas e navegador", () => {
  it("formas pelas colunas do resultado", () => {
    assert.deepEqual(formsFor([{ role: "ward" }, { role: "medida", normalized: true }]), ["auto", "tabela", "barras", "mapa"]);
    assert.deepEqual(formsFor([{ role: "ward" }, { role: "medida" }]), ["auto", "tabela", "barras"], "contagem bruta por ward não vira mapa");
    assert.deepEqual(formsFor([{ role: "celula" }, { role: "medida" }]), ["auto", "tabela", "barras", "mapa"]);
    assert.deepEqual(formsFor([{ role: "tempo" }, { role: "medida" }]), ["auto", "tabela", "linha"]);
    assert.deepEqual(formsFor([{ role: "medida" }]), ["auto", "tabela", "numero"]);
    assert.equal(effectiveForm("mapa", "barras", [{ role: "tempo" }, { role: "medida" }]), "barras", "forma que não cabe volta à automática");
    assert.equal(effectiveForm("tabela", "barras", [{ role: "ward" }, { role: "medida" }]), "tabela");
  });

  it("lê do navegador só o que tem formato de artefato, até 12", () => {
    const ok = art();
    const list = parseArtifacts([ok, { id: 1 }, { ...ok, spec: { dataset: "x", measures: [] } }, null, ...Array.from({ length: 20 }, (_, i) => ({ ...ok, id: `b${i}`, form: "pizza" }))]);
    assert.equal(list.length, 12);
    assert.equal(list[0].id, "a1");
    assert.equal(list[1].form, "auto");
    assert.deepEqual(parseArtifacts("x"), []);
  });
});

describe("artefato a partir da aba Dados", () => {
  it("converte condições E equivalentes", () => {
    assert.deepEqual(
      filtersFromTable({ join: "and", items: [{ column: "u", op: "contains", value: "gas" }, { join: "and", items: [{ column: "n", op: "between", value: 90, value2: 10 }] }, { column: "d", op: "not_empty" }] }),
      [
        { column: "u", op: "contains", value: "gas" },
        { column: "n", op: "gte", value: 10 },
        { column: "n", op: "lte", value: 90 },
        { column: "d", op: "not_null" },
      ],
    );
    assert.deepEqual(filtersFromTable(undefined), []);
  });
  it("recusa o que mudaria o resultado: OU, maior estrito, vazio, não contém", () => {
    assert.equal(filtersFromTable({ join: "or", items: [{ column: "u", op: "eq", value: "a" }, { column: "u", op: "eq", value: "b" }] }), null);
    assert.equal(filtersFromTable({ join: "and", items: [{ column: "n", op: "gt", value: 1 }] }), null);
    assert.equal(filtersFromTable({ join: "and", items: [{ column: "u", op: "empty" }] }), null);
    assert.equal(filtersFromTable({ join: "and", items: [{ column: "u", op: "not_contains", value: "x" }] }), null);
  });
});
