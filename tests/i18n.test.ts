// Idiomas: todo texto da interface tem tradução em inglês e francês, com as mesmas variáveis.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { extractKeys, placeholders } from "../scripts/i18n-keys.mjs";
import en from "../lib/i18n/en.ts";
import fr from "../lib/i18n/fr.ts";
import { langFromHeaders, langPath, tr } from "../lib/i18n/index.ts";

const keys = extractKeys();

describe("dicionários", () => {
  it("o código tem chaves para extrair", () => {
    assert.ok(keys.size > 500, `só ${keys.size} chaves`);
  });
  for (const [name, dict] of [["en", en], ["fr", fr]] as const) {
    it(`${name} cobre todas as chaves do código`, () => {
      const missing = [...keys.keys()].filter((k) => !(k in dict));
      assert.deepEqual(missing, [], `sem tradução em ${name}: ${missing.slice(0, 10).join(" | ")}`);
    });
    it(`${name} usa as mesmas variáveis da chave`, () => {
      const bad = Object.entries(dict).filter(([k, v]) => placeholders(k) !== placeholders(v));
      assert.deepEqual(bad, []);
    });
    it(`${name} não tem texto vazio nem chave sobrando`, () => {
      assert.deepEqual(Object.entries(dict).filter(([, v]) => !v.trim()), []);
      const stale = Object.keys(dict).filter((k) => !keys.has(k));
      assert.deepEqual(stale, [], `chaves que o código não usa mais em ${name}: ${stale.slice(0, 10).join(" | ")}`);
    });
  }
});

describe("tradução e idioma do pedido", () => {
  it("preenche variáveis e formata números no idioma", () => {
    assert.equal(tr("pt", "{n} registros", { n: 1234 }), "1.234 registros");
    assert.equal(tr("en", "{n} registros", { n: 1234 }), "1,234 records");
    assert.equal(tr("fr", "{n} registros", { n: 1234 }).replace(/\s/g, " "), "1 234 enregistrements");
  });
  it("chave sem tradução cai no português", () => {
    assert.equal(tr("en", "texto que não existe no dicionário"), "texto que não existe no dicionário");
  });
  it("lê o idioma do cabeçalho x-lang ou do Referer; padrão português", () => {
    assert.equal(langFromHeaders(new Headers({ "x-lang": "fr" })), "fr");
    assert.equal(langFromHeaders(new Headers({ referer: "https://exemplo.test/en?x=1" })), "en");
    assert.equal(langFromHeaders(new Headers({ referer: "https://exemplo.test/" })), "pt");
    assert.equal(langFromHeaders(new Headers({ "x-lang": "de" })), "pt");
  });
  it("português fica na raiz; inglês e francês no prefixo", () => {
    assert.deepEqual([langPath("pt"), langPath("en"), langPath("fr")], ["/", "/en", "/fr"]);
  });
});
