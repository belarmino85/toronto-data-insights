// Relatório do estudo em HTML (M5): escape, gráficos só quando ajudam, limites de linhas e impressão.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { NotebookEntry } from "../lib/notebook.ts";
import { REPORT_ROWS, chartFor, esc, fmt, numericColumns, synthesis, toReportHtml } from "../lib/study/relatorio.ts";

const entry = (p: Partial<NotebookEntry> = {}): NotebookEntry => ({
  id: "e1",
  at: "12/12/2026 10:00",
  question: "Quantos cortes por ward?",
  recorte: "Ward 10 · 2025",
  tool: "rank_by",
  title: "Cortes por ward",
  source: "Utility Cut Permits",
  columns: ["ward", "registros", "taxa"],
  rows: [
    ["10", 120, null],
    ["4", 80, null],
    ["22", 40, null],
  ],
  totalRows: 3,
  caveats: ["Contagem de alvarás, não de obras executadas."],
  sql: "SELECT ward, count(*) FROM t GROUP BY 1",
  ...p,
});

describe("relatório: valores", () => {
  it("escapa HTML", () => {
    assert.equal(esc(`<script>"x"&'y'</script>`), "&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;");
  });
  it("formata números em pt-BR", () => {
    assert.equal(fmt(1234.567), "1.234,57");
    assert.equal(fmt(null), "");
    assert.equal(fmt("abc"), "abc");
  });
  it("detecta colunas numéricas ignorando vazios", () => {
    assert.deepEqual(numericColumns(entry()), [false, true, false]);
  });
});

describe("relatório: gráficos", () => {
  it("barras para ranking curto", () => {
    const c = chartFor(entry());
    assert.equal(c?.kind, "barras");
    assert.equal(c?.points.length, 3);
  });
  it("linha para série no tempo, em ordem", () => {
    const c = chartFor(entry({ tool: "trend_over_time", columns: ["período", "série", "valor"], rows: [["2025-03", null, 3], ["2025-01", null, 1], ["2025-02", null, 2]] }));
    assert.equal(c?.kind, "linha");
    assert.deepEqual(c?.points.map((p) => p.label), ["2025-01", "2025-02", "2025-03"]);
  });
  it("sem gráfico com várias séries, KPI, células, negativos ou poucas linhas", () => {
    assert.equal(chartFor(entry({ tool: "trend_over_time", columns: ["período", "série", "valor"], rows: [["2025-01", "a", 1], ["2025-02", "b", 2], ["2025-03", "a", 3]] })), null);
    assert.equal(chartFor(entry({ tool: "kpi_summary" })), null);
    assert.equal(chartFor(entry({ tool: "show_on_map" })), null);
    assert.equal(chartFor(entry({ rows: [["10", -1, null], ["4", 2, null], ["22", 3, null]] })), null);
    assert.equal(chartFor(entry({ rows: [["10", 1, null], ["4", 2, null]] })), null);
  });
  it("corta barras longas e avisa", () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`w${i}`, 30 - i, null]);
    const c = chartFor(entry({ rows, totalRows: 30 }));
    assert.equal(c?.points.length, 15);
    assert.match(c?.note ?? "", /15 de 30/);
  });
});

describe("relatório: documento", () => {
  it("é autônomo, sem script, e escapa o conteúdo do caderno", () => {
    const html = toReportHtml([entry({ title: "<img src=x onerror=alert(1)>" })], { exportedAt: "13/12/2026" });
    assert.match(html, /^<!DOCTYPE html>/);
    assert.match(html, /Content-Security-Policy/);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x/);
    assert.doesNotMatch(html, /https?:\/\//);
  });
  it("traz capa, ressalvas, consulta e regras de impressão", () => {
    const html = toReportHtml([entry(), entry({ id: "e2", title: "Outro", source: "Utility Cut Permits + Bridge Structures" })], { exportedAt: "13/12/2026", title: "Meu estudo" });
    assert.match(html, /<title>Meu estudo<\/title>/);
    assert.match(html, /Sumário/);
    assert.match(html, /Bridge Structures/);
    assert.match(html, /Ressalvas/);
    assert.match(html, /SELECT ward/);
    assert.match(html, /@page\{size:A4/);
    assert.match(html, /display:table-header-group/);
    assert.match(html, /não causas/);
  });
  it("esconde colunas sem nenhum valor", () => {
    const html = toReportHtml([entry()], { exportedAt: "x" });
    assert.doesNotMatch(html, /<th[^>]*>taxa<\/th>/);
    assert.match(html, /<th[^>]*>registros<\/th>/);
  });
  it("omite a consulta quando pedido", () => {
    assert.doesNotMatch(toReportHtml([entry()], { exportedAt: "x", sql: false }), /SELECT ward/);
  });
  it("limita as linhas e avisa", () => {
    const rows = Array.from({ length: 250 }, (_, i) => [`w${i}`, i, null]);
    const html = toReportHtml([entry({ rows, totalRows: 900 })], { exportedAt: "x" });
    assert.equal((html.match(/<tr>/g) ?? []).length, REPORT_ROWS + 1);
    assert.match(html, /Mostrando 100 de 900 linhas/);
  });
});

describe("relatório: síntese", () => {
  it("junta perguntas, versões e ressalvas repetidas; diz o que foi testado", () => {
    const a = entry({ question: "Q1", caveats: ["comum", "só a"], dataVersion: "v1" });
    const b = entry({ question: "Q2", caveats: ["comum"], dataVersion: "v1" });
    const s = synthesis([a, b], { sessionTests: 0 });
    assert.deepEqual(s.questions, ["Q1", "Q2"]);
    assert.deepEqual(s.versions, ["v1"]);
    assert.deepEqual(s.limitations[0], { text: "comum", items: 2 });
    assert.match(s.testsNote ?? "", /não foram testadas/);
    assert.equal(synthesis([a]).testsNote, null);
    const html = toReportHtml([a, b], { exportedAt: "13/12/2026", sessionTests: 3 });
    assert.match(html, /Síntese/);
    assert.match(html, /3 estudos completos/);
  });
});
