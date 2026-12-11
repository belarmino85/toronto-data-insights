// Testes dos limites impostos pelo banco (PRD seção 11), sem LLM.
// Executar: npm run test:db   (requer data/toronto.duckdb; ver ingestion/build_db.py)
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  QueryRejectedError,
  QueryTimeoutError,
  runReadOnlyQuery,
} from "../lib/db/connection.ts";

describe("consultas permitidas", () => {
  it("executa SELECT e devolve colunas e linhas", async () => {
    const result = await runReadOnlyQuery(
      "SELECT name, row_count FROM catalog_datasets ORDER BY name",
    );
    assert.deepEqual(result.columns, ["name", "row_count"]);
    assert.ok(result.rows.length >= 8);
    assert.equal(result.truncated, false);
  });

  it("aceita ponto e vírgula final", async () => {
    const result = await runReadOnlyQuery("SELECT 1 AS x;");
    assert.deepEqual(result.rows, [{ x: 1 }]);
  });

  it("trunca no limite de linhas e sinaliza", async () => {
    const result = await runReadOnlyQuery("SELECT * FROM range(50)", { maxRows: 10 });
    assert.equal(result.rows.length, 10);
    assert.equal(result.truncated, true);
  });

  it("não permite pedir mais linhas que o teto da plataforma", async () => {
    const result = await runReadOnlyQuery("SELECT * FROM range(20000)", { maxRows: 50_000 });
    assert.equal(result.rows.length, 10_000);
    assert.equal(result.truncated, true);
  });
});

describe("consultas rejeitadas", () => {
  const rejected: [string, string][] = [
    ["múltiplas instruções", "SELECT 1; SELECT 2"],
    ["escrita", "CREATE TABLE x AS SELECT 1"],
    ["remoção", "DROP TABLE catalog_datasets"],
    ["alteração de configuração", "SET enable_external_access = true"],
    ["instalação de extensão", "INSTALL httpfs"],
    ["anexar outro banco", "ATTACH 'outro.duckdb' AS o"],
    ["cópia para arquivo", "COPY catalog_datasets TO 'saida.csv'"],
  ];
  for (const [label, sql] of rejected) {
    it(`rejeita ${label}`, async () => {
      await assert.rejects(runReadOnlyQuery(sql));
    });
  }

  it("rejeita instrução que não é SELECT com erro próprio", async () => {
    await assert.rejects(runReadOnlyQuery("DELETE FROM catalog_datasets"), QueryRejectedError);
  });

  it("bloqueia leitura de arquivos locais dentro de um SELECT", async () => {
    await assert.rejects(runReadOnlyQuery("SELECT * FROM read_csv('package.json')"));
  });

  it("bloqueia leitura de URLs dentro de um SELECT", async () => {
    await assert.rejects(
      runReadOnlyQuery("SELECT * FROM read_parquet('https://example.com/x.parquet')"),
    );
  });
});

describe("travas da instância", () => {
  it("mantém as travas em conexões sucessivas", async () => {
    for (let i = 0; i < 3; i++) {
      const result = await runReadOnlyQuery(
        "SELECT current_setting('enable_external_access') AS ext, current_setting('lock_configuration') AS locked",
      );
      assert.deepEqual(result.rows, [{ ext: false, locked: true }]);
    }
  });
});

describe("tempo máximo", () => {
  it("interrompe consulta que passa do limite", async () => {
    await assert.rejects(
      runReadOnlyQuery(
        "SELECT count(*) FROM range(100000000) a, range(1000) b WHERE a.range * b.range = 7",
        { timeoutMs: 300 },
      ),
      QueryTimeoutError,
    );
  });
});
