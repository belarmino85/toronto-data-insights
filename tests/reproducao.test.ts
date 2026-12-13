import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { entryFromTool } from "../lib/notebook.ts";
import { reproductionFiles } from "../lib/study/reproducao.ts";
import { crc32, zipStore } from "../lib/study/zip.ts";

const meta = { id: "1", at: "13/12/2026 10:00", question: "Quantos cortes?", recorte: "Toronto, 2025" };
const output = {
  purpose: "cortes por ward",
  datasetTitle: "Cortes de vala",
  spec: { dataset: "utility_cut_permits", measures: [{ op: "count" }], group_by: ["ward"], from: "2025", to: "2025" },
  sql: "SELECT ward, count(*) FROM utility_cut_permits WHERE x = ? GROUP BY 1",
  params: ["utility_cut_permits", "2025-01-01"],
  columns: [{ name: "ward", label: "Ward" }, { name: "n", label: "Cortes" }],
  rows: [{ ward: "10", n: 5 }],
  treatments: [],
  caveats: ["ressalva"],
  dataVersion: "toronto-20261201T0300-ab12cd34ef56",
};

describe("pacote de reprodução", () => {
  it("o retrato de query_data guarda parâmetros e ficha", () => {
    const e = entryFromTool("query_data", output, meta);
    assert.ok(e);
    assert.deepEqual(e.params, ["utility_cut_permits", "2025-01-01"]);
    assert.deepEqual(e.spec, output.spec);
  });

  it("arquivos: leia-me com a versão, dados, SQL, parâmetros, script e ficha", () => {
    const e = entryFromTool("query_data", output, meta)!;
    const files = reproductionFiles(e, "pt");
    assert.deepEqual(files.map((f) => f.name), ["LEIAME.md", "dados.csv", "consulta.sql", "parametros.json", "reproduzir.py", "ficha.json"]);
    assert.match(files[0].text, /toronto-20261201T0300-ab12cd34ef56/);
    assert.deepEqual(JSON.parse(files[3].text), ["utility_cut_permits", "2025-01-01"]);
    assert.match(files[4].text, /read_only=True/);
    const noSql = reproductionFiles({ ...e, sql: undefined, spec: undefined }, "en");
    assert.deepEqual(noSql.map((f) => f.name), ["LEIAME.md", "dados.csv"]);
  });

  it("zip sem compressão: CRC conhecido, assinaturas e diretório central", () => {
    const enc = new TextEncoder();
    assert.equal(crc32(enc.encode("hello")), 0x3610a686);
    const zip = zipStore([
      { name: "a.txt", data: enc.encode("hello") },
      { name: "pasta/ç.txt", data: enc.encode("olá") },
    ]);
    const view = new DataView(zip.buffer);
    assert.equal(view.getUint32(0, true), 0x04034b50);
    const end = zip.length - 22;
    assert.equal(view.getUint32(end, true), 0x06054b50);
    assert.equal(view.getUint16(end + 10, true), 2);
    const dirOffset = view.getUint32(end + 16, true);
    assert.equal(view.getUint32(dirOffset, true), 0x02014b50);
    assert.equal(view.getUint32(dirOffset + 16, true), 0x3610a686);
    assert.equal(new TextDecoder().decode(zip.slice(30, 35)), "a.txt");
  });
});
