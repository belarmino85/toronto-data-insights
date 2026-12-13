/**
 * Relatório do estudo em HTML (M5): o caderno inteiro num arquivo único, sem script nem recurso
 * externo, pensado para leitura na tela e para impressão em PDF (A4, cabeçalho de tabela repetido
 * em cada página, nada cortado no meio de um gráfico). Os retratos são os do caderno: números
 * congelados no momento em que foram fixados. Funções puras, usadas no navegador e nos testes.
 */

import { LOCALE, tr, type Lang, type Vars } from "../i18n/index.ts";
import type { Cell, NotebookEntry } from "../notebook.ts";

/** Linhas de cada tabela no relatório; o CSV do item, no app, traz o retrato inteiro. */
export const REPORT_ROWS = 100;
const BAR_MAX = 15;
const ACCENT = "#1d5fbf";

export type ReportOptions = {
  title?: string;
  exportedAt: string;
  /** inclui a consulta SQL de cada item (padrão: sim) */
  sql?: boolean;
  /** idioma do relatório (padrão: português) */
  lang?: Lang;
  /** estudos completos (testados contra o acaso) feitos na sessão; ausente = desconhecido */
  sessionTests?: number;
};

export type Synthesis = {
  questions: string[];
  versions: string[];
  /** ressalvas que se repetem entre os itens primeiro, com o número de itens em que aparecem */
  limitations: { text: string; items: number }[];
  /** frase sobre os testes contra o acaso (Roadmap P1-11) */
  testsNote: string | null;
};

/**
 * Síntese do estudo (Roadmap P1-11), montada em código a partir do caderno, sem modelo: perguntas,
 * versões dos dados, limitações consolidadas e o que foi (ou não) testado contra o acaso.
 */
export function synthesis(entries: NotebookEntry[], opts: Pick<ReportOptions, "sessionTests" | "lang"> = {}): Synthesis {
  const t: Tr = (k, v) => tr(opts.lang ?? "pt", k, v);
  const count = new Map<string, number>();
  for (const e of entries) for (const c of uniq(e.caveats)) count.set(c, (count.get(c) ?? 0) + 1);
  const limitations = [...count]
    .map(([text, items]) => ({ text, items }))
    .sort((a, b) => b.items - a.items || a.text.localeCompare(b.text))
    .slice(0, 12);
  const n = opts.sessionTests;
  const testsNote =
    n === undefined
      ? null
      : n === 0
        ? t("Nenhum estudo completo nesta sessão: as relações vistas nos itens não foram testadas contra o acaso.")
        : n === 1
          ? t("1 estudo completo nesta sessão, com revisão crítica.")
          : t("{n} estudos completos nesta sessão; a revisão crítica corrigiu cada valor-p pelos demais.", { n });
  return {
    questions: uniq(entries.map((e) => e.question).filter(Boolean)),
    versions: uniq(entries.map((e) => e.dataVersion ?? "").filter(Boolean)),
    limitations,
    testsNote,
  };
}

type Tr = (k: string, v?: Vars) => string;
const ptT: Tr = (k, v) => tr("pt", k, v);

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]);

const NUMS = new Map<Lang, Intl.NumberFormat>();
const numFmt = (lang: Lang) => {
  let f = NUMS.get(lang);
  if (!f) NUMS.set(lang, (f = new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 2 })));
  return f;
};
export function fmt(v: Cell, lang: Lang = "pt"): string {
  if (v === null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? numFmt(lang).format(v) : String(v);
  return v;
}

const isNum = (v: Cell): v is number => typeof v === "number" && Number.isFinite(v);

/** Coluna numérica: todos os valores preenchidos são números (e há ao menos um). */
export function numericColumns(e: Pick<NotebookEntry, "columns" | "rows">): boolean[] {
  return e.columns.map((_, i) => {
    let seen = false;
    for (const r of e.rows) {
      const v = r[i] ?? null;
      if (v === null) continue;
      if (!isNum(v)) return false;
      seen = true;
    }
    return seen;
  });
}

const PERIOD = /^\d{4}(-\d{2}){0,2}$/;

export type ChartPlan = { kind: "barras" | "linha"; points: { label: string; value: number }[]; note?: string };

/**
 * Gráfico que acompanha a tabela, quando ele ajuda a ler: barras para rankings curtos e linha para
 * uma série no tempo. Nada de gráfico para KPI, células H3, valores negativos ou várias séries.
 */
export function chartFor(e: NotebookEntry, t: Tr = ptT): ChartPlan | null {
  if (e.tool === "kpi_summary" || e.tool === "show_on_map" || e.columns.length < 2 || e.rows.length < 3) return null;
  const nums = numericColumns(e);
  if (nums[0]) return null;
  const key = 0;
  let val = nums.findIndex((n, i) => n && i > 0);
  if (e.tool === "trend_over_time") {
    const series = new Set(e.rows.map((r) => r[1] ?? ""));
    if (series.size > 1) return null;
    val = 2;
  }
  if (val < 0 || !nums[val]) return null;
  // mais de uma coluna de texto (por exemplo, ward e categoria) pede tabela, não um gráfico simples
  const textCols = e.columns.filter((_, i) => !nums[i] && e.rows.some((r) => (r[i] ?? null) !== null)).length;
  if (textCols > 1 && e.tool !== "trend_over_time") return null;

  const points = e.rows
    .filter((r) => r[key] !== null && isNum(r[val] ?? null))
    .map((r) => ({ label: String(r[key]), value: r[val] as number }));
  if (points.length < 3 || points.some((p) => p.value < 0)) return null;

  if (points.every((p) => PERIOD.test(p.label))) {
    points.sort((a, b) => a.label.localeCompare(b.label));
    return { kind: "linha", points };
  }
  if (points.length > BAR_MAX) return { kind: "barras", points: points.slice(0, BAR_MAX), note: t("Primeiras {n} de {total} linhas, na ordem da tabela.", { n: BAR_MAX, total: points.length }) };
  return { kind: "barras", points };
}

const W = 680;
const trunc = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function barsSvg(points: ChartPlan["points"], label: string, f: (v: number) => string = (v) => fmt(v)): string {
  const longest = Math.max(...points.map((p) => Math.min(p.label.length, 34)));
  const labelW = Math.min(210, Math.max(36, longest * 6.2 + 14));
  const valueW = 80;
  const h = 16;
  const gap = 6;
  const max = Math.max(...points.map((p) => p.value)) || 1;
  const plotW = W - labelW - valueW;
  const height = points.length * (h + gap) + gap;
  const rows = points
    .map((p, i) => {
      const y = gap + i * (h + gap);
      const w = Math.max(p.value > 0 ? 2 : 0, (p.value / max) * plotW);
      return (
        `<text x="${labelW - 8}" y="${y + h / 2}" text-anchor="end" dominant-baseline="central" class="lb">${esc(trunc(p.label, 34))}</text>` +
        `<rect x="${labelW}" y="${y}" width="${w.toFixed(1)}" height="${h}" rx="3" fill="${ACCENT}"/>` +
        `<text x="${labelW + w + 6}" y="${y + h / 2}" dominant-baseline="central" class="vl">${esc(f(p.value))}</text>`
      );
    })
    .join("");
  return `<svg viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(label)}"><line x1="${labelW}" y1="0" x2="${labelW}" y2="${height}" class="ax"/>${rows}</svg>`;
}

function lineSvg(points: ChartPlan["points"], label: string, f: (v: number) => string = (v) => fmt(v)): string {
  const left = 64;
  const right = 16;
  const top = 12;
  const bottom = 28;
  const height = 220;
  const plotW = W - left - right;
  const plotH = height - top - bottom;
  const max = niceMax(Math.max(...points.map((p) => p.value)));
  const x = (i: number) => left + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1]
    .map((t) => {
      const v = max * t;
      return `<line x1="${left}" y1="${y(v).toFixed(1)}" x2="${W - right}" y2="${y(v).toFixed(1)}" class="${t === 0 ? "ax" : "gr"}"/><text x="${left - 6}" y="${y(v).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="tk">${esc(f(v))}</text>`;
    })
    .join("");
  const idx = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])];
  const xl = idx
    .map((i) => `<text x="${x(i).toFixed(1)}" y="${height - 8}" text-anchor="${i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}" class="tk">${esc(points[i].label)}</text>`)
    .join("");
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const dots = points.length <= 40 ? points.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="2.5" fill="${ACCENT}"/>`).join("") : "";
  return `<svg viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(label)}">${ticks}${xl}<path d="${d}" fill="none" stroke="${ACCENT}" stroke-width="2" stroke-linejoin="round"/>${dots}</svg>`;
}

function chartHtml(e: NotebookEntry, t: Tr, lang: Lang): string {
  const plan = chartFor(e, t);
  if (!plan) return "";
  const label = `${plan.kind === "linha" ? t("Gráfico de linha") : t("Gráfico de barras")}: ${e.title}`;
  const f = (v: number) => fmt(v, lang);
  const svg = plan.kind === "linha" ? lineSvg(plan.points, label, f) : barsSvg(plan.points, label, f);
  return `<figure class="chart">${svg}${plan.note ? `<figcaption>${esc(plan.note)}</figcaption>` : ""}</figure>`;
}

function tableHtml(e: NotebookEntry, t: Tr, lang: Lang): string {
  if (!e.columns.length) return "";
  const nums = numericColumns(e);
  // colunas sem nenhum valor (taxa sem denominador, série única) só ocupariam espaço no papel
  const keep = e.columns.map((_, i) => i).filter((i) => e.rows.length === 0 || e.rows.some((r) => (r[i] ?? null) !== null && r[i] !== ""));
  const head = keep.map((i) => `<th${nums[i] ? ' class="n"' : ""}>${esc(e.columns[i])}</th>`).join("");
  const body = e.rows
    .slice(0, REPORT_ROWS)
    .map((r) => `<tr>${keep.map((i) => `<td${nums[i] ? ' class="n"' : ""}>${esc(fmt(r[i] ?? null, lang))}</td>`).join("")}</tr>`)
    .join("");
  const shown = Math.min(e.rows.length, REPORT_ROWS);
  const note =
    e.totalRows > shown
      ? `<p class="note">${esc(t("Mostrando {n} de {total} linhas. O CSV do item, no caderno do app, traz {csv}.", { n: shown, total: e.totalRows, csv: Math.min(e.rows.length, e.totalRows) }))}</p>`
      : "";
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${note}`;
}

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

/** O caderno inteiro num HTML autônomo, pronto para salvar ou imprimir em PDF. */
export function toReportHtml(entries: NotebookEntry[], opts: ReportOptions): string {
  const lang = opts.lang ?? "pt";
  const t: Tr = (k, v) => tr(lang, k, v);
  const title = (opts.title ?? "").trim().slice(0, 160) || t("Estudo com dados abertos de Toronto");
  const withSql = opts.sql !== false;
  const fontes = uniq(entries.flatMap((e) => e.source.split(" + ")));
  const recortes = uniq(entries.map((e) => e.recorte));
  const syn = synthesis(entries, { sessionTests: opts.sessionTests, lang });
  const synHtml = [
    syn.questions.length ? `<h3>${esc(t("Perguntas"))}</h3><ul>${syn.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>` : "",
    syn.limitations.length
      ? `<h3>${esc(t("Limitações consolidadas"))}</h3><ul>${syn.limitations
          .map((l) => `<li>${esc(l.text)}${l.items > 1 ? ` <span class="muted">(${esc(t("{n} itens", { n: l.items }))})</span>` : ""}</li>`)
          .join("")}</ul>`
      : "",
    syn.testsNote ? `<p>${esc(syn.testsNote)}</p>` : "",
  ].join("");

  const toc = entries.map((e, i) => `<li><a href="#item-${i + 1}">${esc(e.title)}</a></li>`).join("");
  const items = entries
    .map((e, i) => {
      const meta = [
        e.question ? `<dt>${esc(t("Pergunta"))}</dt><dd>${esc(e.question)}</dd>` : "",
        `<dt>${esc(t("Fonte"))}</dt><dd>${esc(e.source || t("não informada"))}</dd>`,
        `<dt>${esc(t("Recorte"))}</dt><dd>${esc(e.recorte || t("sem recorte"))}</dd>`,
        `<dt>${esc(t("Fixado em"))}</dt><dd>${esc(e.at)}</dd>`,
      ].join("");
      const caveats = e.caveats.length ? `<div class="caveats"><h3>${esc(t("Ressalvas"))}</h3><ul>${e.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>` : "";
      const sql = withSql && e.sql ? `<div class="sql"><h3>${esc(t("Consulta"))}</h3><pre>${esc(e.sql)}</pre></div>` : "";
      return `<section class="item" id="item-${i + 1}"><header><span class="num">${i + 1}</span><h2>${esc(e.title)}</h2></header><dl>${meta}</dl>${chartHtml(e, t, lang)}${tableHtml(e, t, lang)}${caveats}${sql}</section>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="${LOCALE[lang]}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Toronto Data Insights">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<section class="cover">
<p class="kicker">Toronto Data Insights · ${esc(t("relatório do estudo"))}</p>
<h1>${esc(title)}</h1>
<p class="lead">${esc(t("Exportado em {data}.", { data: opts.exportedAt }))} ${esc(entries.length === 1 ? t("1 item do caderno.") : t("{n} itens do caderno.", { n: entries.length }))}</p>
<dl class="summary">
<dt>${esc(t("Fontes"))}</dt><dd>${fontes.length ? fontes.map(esc).join("<br>") : esc(t("nenhuma"))}</dd>
<dt>${esc(t("Recortes"))}</dt><dd>${recortes.length ? recortes.map(esc).join("<br>") : esc(t("sem recorte"))}</dd>
${syn.versions.length ? `<dt>${esc(t("Versões dos dados"))}</dt><dd>${syn.versions.map(esc).join("<br>")}</dd>` : ""}
</dl>
${synHtml ? `<div class="synthesis"><h2>${esc(t("Síntese"))}</h2>${synHtml}</div>` : ""}
<p class="disclaimer">${esc(t("Dados abertos da cidade de Toronto. Os resultados são descritivos: mostram contagens, totais e associações nos dados, não causas. Cada item é um retrato do momento em que foi fixado no caderno."))}</p>
<p class="screen-only hint">${esc(t("Para gerar o PDF: Imprimir (Ctrl+P) e escolha \"Salvar como PDF\". O layout já está ajustado para A4."))}</p>
${entries.length > 1 ? `<nav><h2>${esc(t("Sumário"))}</h2><ol>${toc}</ol></nav>` : ""}
</section>
${items}
</main>
</body>
</html>
`;
}

const CSS = `
:root{--ink:#1a1d21;--muted:#5b6470;--rule:#d9dde3;--soft:#f3f5f7;--accent:${ACCENT};color-scheme:light}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font:10.5pt/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{max-width:820px;margin:0 auto;padding:40px 28px 64px}
h1{font-size:22pt;line-height:1.2;margin:.2em 0 .4em;letter-spacing:-.01em}
h2{font-size:13pt;line-height:1.3;margin:0}
h3{font-size:9pt;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:14px 0 4px}
.kicker{font-size:9pt;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:0}
.lead{color:var(--muted);margin:0 0 18px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:3px 14px;margin:10px 0 12px;font-size:9.5pt}
dt{color:var(--muted)}
dd{margin:0}
.summary{border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);padding:10px 0}
.disclaimer{font-size:9pt;color:var(--muted);margin:14px 0}
.hint{font-size:9pt;background:var(--soft);border-radius:6px;padding:8px 10px}
nav ol{padding-left:1.4em;margin:6px 0 0}
nav li{margin:2px 0}
nav a{color:var(--ink);text-decoration:none}
nav a:hover{text-decoration:underline}
.item{border-top:2px solid var(--ink);margin-top:36px;padding-top:12px}
.item header{display:flex;gap:10px;align-items:baseline;break-after:avoid;page-break-after:avoid}
.num{font-variant-numeric:tabular-nums;color:var(--muted);font-weight:600;min-width:1.4em}
.chart{margin:10px 0 12px;break-inside:avoid;page-break-inside:avoid}
.chart svg{width:100%;height:auto;display:block}
.chart figcaption,.note{font-size:8.5pt;color:var(--muted);margin:4px 0 0}
svg text{font-family:inherit;font-size:10px;fill:var(--ink)}
svg .tk{fill:var(--muted);font-size:9.5px}
svg .vl{font-variant-numeric:tabular-nums}
svg .ax{stroke:#9aa3ad;stroke-width:1}
svg .gr{stroke:#e6e9ed;stroke-width:1}
table{width:100%;border-collapse:collapse;font-size:9pt;margin:8px 0 0}
thead{display:table-header-group}
th{text-align:left;font-weight:600;border-bottom:1.5px solid var(--ink);padding:4px 8px 4px 0;vertical-align:bottom}
td{border-bottom:1px solid var(--rule);padding:3px 8px 3px 0;vertical-align:top;overflow-wrap:anywhere}
.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
th:last-child,td:last-child{padding-right:0}
tr{break-inside:avoid;page-break-inside:avoid}
.caveats ul{margin:0;padding-left:1.2em;font-size:9pt}
.synthesis{margin-top:1.2em}.synthesis h3{font-size:10.5pt;margin:.8em 0 .3em}.synthesis ul{margin:0;padding-left:1.2em;font-size:9.5pt}.muted{color:var(--muted)}
.caveats li{margin:2px 0}
.sql pre{margin:0;background:var(--soft);border-radius:4px;padding:8px 10px;font:8pt/1.45 ui-monospace,"Cascadia Mono",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
@page{size:A4;margin:16mm 14mm 18mm}
@page{@bottom-right{content:counter(page) " / " counter(pages);font:8pt system-ui,sans-serif;color:#5b6470}}
@media print{
  main{max-width:none;padding:0}
  .screen-only{display:none}
  .cover{break-after:page;page-break-after:always}
  .item{margin-top:0;padding-top:8px}
  .item + .item{margin-top:22px}
  nav a{text-decoration:none}
  .caveats,.sql{break-inside:avoid;page-break-inside:avoid}
  h2,h3{break-after:avoid;page-break-after:avoid}
}
`;
