/**
 * Caderno do estudo: retratos de resultados fixados pelo usuário, guardados no navegador e
 * exportados em Markdown e CSV. Funções puras (sem banco nem DOM) para poderem ser testadas.
 */

import { tr, type Lang } from "./i18n/index.ts";

export type Cell = string | number | null;

export type NotebookEntry = {
  id: string;
  at: string;
  question: string;
  recorte: string;
  tool: string;
  title: string;
  source: string;
  columns: string[];
  rows: Cell[][];
  /** linhas do resultado original, quando o retrato guardou menos */
  totalRows: number;
  caveats: string[];
  sql?: string;
  /** versão do banco de onde veio o resultado (a base é republicada pela ingestão) */
  dataVersion?: string;
  /** parâmetros do SQL, na ordem dos ? (pacote de reprodução) */
  params?: (string | number)[];
  /** ficha da consulta estruturada (query_data) */
  spec?: unknown;
};

export const NOTEBOOK_TOOLS = ["query_data", "run_query", "rank_by", "trend_over_time", "kpi_summary", "show_on_map", "show_points"] as const;
export const MAX_ENTRY_ROWS = 500;
export const MAX_ENTRIES = 50;
const MD_ROWS = 50;

type Meta = { id: string; at: string; question: string; recorte: string };
type AnyOut = Record<string, unknown>;

const cell = (v: unknown): Cell => (v === null || v === undefined ? null : typeof v === "number" ? v : typeof v === "boolean" ? String(v) : typeof v === "object" ? JSON.stringify(v) : String(v));
const arr = <T = AnyOut>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function build(meta: Meta, tool: string, title: string, source: string, columns: string[], all: Cell[][], caveats: unknown, sql?: unknown): NotebookEntry {
  return {
    ...meta,
    tool,
    title,
    source,
    columns,
    rows: all.slice(0, MAX_ENTRY_ROWS),
    totalRows: all.length,
    caveats: arr<string>(caveats).filter((c) => typeof c === "string"),
    ...(typeof sql === "string" && sql ? { sql } : {}),
  };
}

/** Retrato de uma saída de ferramenta; null quando a ferramenta não vai para o caderno. */
export function entryFromTool(tool: string, output: unknown, meta: Meta, lang: Lang = "pt"): NotebookEntry | null {
  const entry = entryOf(tool, output, meta, lang);
  const version = entry ? str((output as AnyOut).dataVersion).slice(0, 80) : "";
  return entry && version ? { ...entry, dataVersion: version } : entry;
}

function entryOf(tool: string, output: unknown, meta: Meta, lang: Lang): NotebookEntry | null {
  if (!output || typeof output !== "object") return null;
  const t = (k: string, v?: Record<string, string | number>) => tr(lang, k, v);
  const o = output as AnyOut;
  const source = [str(o.datasetTitle), str(o.crossTitle)].filter(Boolean).join(" + ");
  switch (tool) {
    case "query_data": {
      const cols = arr<{ name: string; label?: string }>(o.columns);
      const rows = arr(o.rows).map((r) => cols.map((c) => cell(r[c.name])));
      const params = arr<unknown>(o.params).filter((p): p is string | number => typeof p === "string" || typeof p === "number");
      return {
        ...build(meta, tool, str(o.purpose) || source, source, cols.map((c) => c.label || c.name), rows, [...arr<string>(o.treatments), ...arr<string>(o.caveats)], o.sql),
        ...(Array.isArray(o.params) ? { params } : {}),
        ...(o.spec && typeof o.spec === "object" ? { spec: o.spec } : {}),
      };
    }
    case "run_query": {
      const cols = arr<string>(o.columns);
      const rows = arr(o.rows).map((r) => cols.map((c) => cell(r[c])));
      return build(meta, tool, str(o.purpose) || t("Consulta"), t("consulta SQL"), cols, rows, [], o.sql);
    }
    case "rank_by": {
      const rows = arr(o.rows).map((r) => [cell(r.label ?? r.key), cell(r.value), cell(r.rate)]);
      const by = o.by === "ward" ? "ward" : o.by === "h3_9" ? t("célula") : str(o.dimension) || t("valor");
      return build(meta, tool, `${source}: ${t("ranking por {grupo}", { grupo: by })}`, source, [by, str(o.metric) || t("valor"), t("taxa")], rows, o.caveats);
    }
    case "trend_over_time": {
      const rows = arr(o.points).map((p) => [cell(p.period), cell(p.series), cell(p.value)]);
      return build(meta, tool, `${source}: ${t("evolução de {metrica}", { metrica: str(o.metric) })}`, source, [t("período"), t("série"), t("valor")], rows, o.caveats);
    }
    case "kpi_summary": {
      const prev = o.previous as AnyOut | null;
      const top = o.topWard as AnyOut | null;
      const rows: Cell[][] = [[t("{de} a {ate}", { de: str(o.from), ate: str(o.to) }), cell(o.value)]];
      if (prev) rows.push([`${t("{de} a {ate}", { de: str(prev.from), ate: str(prev.to) })} ${t("(anterior)")}`, cell(prev.value)]);
      if (o.changePct !== null && o.changePct !== undefined) rows.push([t("variação (%)"), cell(o.changePct)]);
      if (top) rows.push([`${t("ward com mais:")} ${str(top.ward)}${top.name ? ` ${str(top.name)}` : ""}`, cell(top.value)]);
      return build(meta, tool, `${source}: ${str(o.metric)}`, source, [t("recorte"), t("valor")], rows, o.caveats);
    }
    case "show_on_map": {
      const rows = arr(o.cells).map((c) => [cell(c.cell), cell(c.ward), cell(c.value)]);
      return build(meta, tool, `${source}: ${str(o.metric)} ${t("por célula")}`, source, [t("célula H3"), "ward", t("valor")], rows, o.caveats);
    }
    case "show_points": {
      const rows = arr(o.categories).map((c) => [cell(c.name), cell(c.count)]);
      return build(meta, tool, `${source}${o.colorBy ? ` ${t("por {grupo}", { grupo: str(o.colorBy).replace(/_/g, " ") })}` : ""}`, source, [str(o.colorBy) || t("categoria"), t("registros")], rows, o.caveats);
    }
    default:
      return null;
  }
}

const mdCell = (v: Cell) => (v === null ? "" : String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " "));

/** Caderno inteiro em Markdown: uma seção por item, com tabela, ressalvas e SQL. */
export function toMarkdown(entries: NotebookEntry[], exportedAt: string, lang: Lang = "pt"): string {
  const t = (k: string, v?: Record<string, string | number>) => tr(lang, k, v);
  const out = [`# ${t("Caderno do estudo")}`, ``, t("Exportado em {data}. Fonte: dados abertos da cidade de Toronto. Resultados descritivos.", { data: exportedAt }), ``];
  entries.forEach((e, i) => {
    out.push(`## ${i + 1}. ${e.title}`, ``);
    if (e.question) out.push(`- ${t("Pergunta:")} ${e.question}`);
    out.push(`- ${t("Fonte:")} ${e.source || t("não informada")}`, `- ${t("Recorte:")} ${e.recorte}`, `- ${t("Fixado em:")} ${e.at}`);
    if (e.dataVersion) out.push(`- ${t("Versão dos dados:")} ${e.dataVersion}`);
    out.push(``);
    if (e.columns.length) {
      out.push(`| ${e.columns.map((c) => mdCell(c)).join(" | ")} |`, `| ${e.columns.map(() => "---").join(" | ")} |`);
      for (const r of e.rows.slice(0, MD_ROWS)) out.push(`| ${r.map(mdCell).join(" | ")} |`);
      if (e.totalRows > MD_ROWS) out.push(``, t("Mostrando {n} de {total} linhas; o CSV do item traz {csv}.", { n: MD_ROWS, total: e.totalRows, csv: Math.min(e.totalRows, MAX_ENTRY_ROWS) }));
      out.push(``);
    }
    if (e.caveats.length) out.push(t("Ressalvas:"), ``, ...e.caveats.map((c) => `- ${c}`), ``);
    if (e.sql) out.push("```sql", e.sql, "```", ``);
  });
  return out.join("\n");
}

/** Um campo de CSV, com aspas quando preciso e sem abrir fórmula em planilhas. */
export function csvField(v: Cell): string {
  if (v === null) return "";
  if (typeof v === "number") return String(v);
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(e: NotebookEntry): string {
  return [e.columns, ...e.rows].map((r) => r.map((v) => csvField(v)).join(",")).join("\r\n") + "\r\n";
}

/** Nome de arquivo seguro a partir do título. */
export function fileName(title: string, ext: string): string {
  const base = title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return `${base || "caderno"}.${ext}`;
}

/** Recorte efetivamente aplicado a um resultado, lido da saída da ferramenta. */
export function recorteOfOutput(output: unknown): { ward?: string; from?: string; to?: string } {
  if (!output || typeof output !== "object") return {};
  const o = output as AnyOut;
  const spec = (o.spec ?? {}) as AnyOut;
  const wardFilter = arr<{ column?: unknown; op?: unknown; value?: unknown }>(spec.filters).find((f) => f.column === "ward" && f.op === "eq");
  const ward = str(o.ward) || (wardFilter ? String(wardFilter.value) : "");
  const from = str(o.from) || str(spec.from);
  const to = str(o.to) || str(spec.to);
  return { ...(ward ? { ward } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) };
}
