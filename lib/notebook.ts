/**
 * Caderno do estudo: retratos de resultados fixados pelo usuário, guardados no navegador e
 * exportados em Markdown e CSV. Funções puras (sem banco nem DOM) para poderem ser testadas.
 */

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
export function entryFromTool(tool: string, output: unknown, meta: Meta): NotebookEntry | null {
  if (!output || typeof output !== "object") return null;
  const o = output as AnyOut;
  const source = [str(o.datasetTitle), str(o.crossTitle)].filter(Boolean).join(" + ");
  switch (tool) {
    case "query_data": {
      const cols = arr<{ name: string; label?: string }>(o.columns);
      const rows = arr(o.rows).map((r) => cols.map((c) => cell(r[c.name])));
      return build(meta, tool, str(o.purpose) || source, source, cols.map((c) => c.label || c.name), rows, [...arr<string>(o.treatments), ...arr<string>(o.caveats)], o.sql);
    }
    case "run_query": {
      const cols = arr<string>(o.columns);
      const rows = arr(o.rows).map((r) => cols.map((c) => cell(r[c])));
      return build(meta, tool, str(o.purpose) || "Consulta", "consulta SQL", cols, rows, [], o.sql);
    }
    case "rank_by": {
      const rows = arr(o.rows).map((r) => [cell(r.label ?? r.key), cell(r.value), cell(r.rate)]);
      const by = o.by === "ward" ? "ward" : o.by === "h3_9" ? "célula" : str(o.dimension) || "valor";
      return build(meta, tool, `${source}: ranking por ${by}`, source, [by, str(o.metric) || "valor", "taxa"], rows, o.caveats);
    }
    case "trend_over_time": {
      const rows = arr(o.points).map((p) => [cell(p.period), cell(p.series), cell(p.value)]);
      return build(meta, tool, `${source}: evolução de ${str(o.metric)}`, source, ["período", "série", "valor"], rows, o.caveats);
    }
    case "kpi_summary": {
      const prev = o.previous as AnyOut | null;
      const top = o.topWard as AnyOut | null;
      const rows: Cell[][] = [[`${str(o.from)} a ${str(o.to)}`, cell(o.value)]];
      if (prev) rows.push([`${str(prev.from)} a ${str(prev.to)} (anterior)`, cell(prev.value)]);
      if (o.changePct !== null && o.changePct !== undefined) rows.push(["variação (%)", cell(o.changePct)]);
      if (top) rows.push([`ward com mais: ${str(top.ward)}${top.name ? ` ${str(top.name)}` : ""}`, cell(top.value)]);
      return build(meta, tool, `${source}: ${str(o.metric)}`, source, ["recorte", "valor"], rows, o.caveats);
    }
    case "show_on_map": {
      const rows = arr(o.cells).map((c) => [cell(c.cell), cell(c.ward), cell(c.value)]);
      return build(meta, tool, `${source}: ${str(o.metric)} por célula`, source, ["célula H3", "ward", "valor"], rows, o.caveats);
    }
    case "show_points": {
      const rows = arr(o.categories).map((c) => [cell(c.name), cell(c.count)]);
      return build(meta, tool, `${source}${o.colorBy ? ` por ${str(o.colorBy).replace(/_/g, " ")}` : ""}`, source, [str(o.colorBy) || "categoria", "registros"], rows, o.caveats);
    }
    default:
      return null;
  }
}

const mdCell = (v: Cell) => (v === null ? "" : String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " "));

/** Caderno inteiro em Markdown: uma seção por item, com tabela, ressalvas e SQL. */
export function toMarkdown(entries: NotebookEntry[], exportedAt: string): string {
  const out = [`# Caderno do estudo`, ``, `Exportado em ${exportedAt}. Fonte: dados abertos da cidade de Toronto. Resultados descritivos.`, ``];
  entries.forEach((e, i) => {
    out.push(`## ${i + 1}. ${e.title}`, ``);
    if (e.question) out.push(`- Pergunta: ${e.question}`);
    out.push(`- Fonte: ${e.source || "não informada"}`, `- Recorte: ${e.recorte}`, `- Fixado em: ${e.at}`, ``);
    if (e.columns.length) {
      out.push(`| ${e.columns.map((c) => mdCell(c)).join(" | ")} |`, `| ${e.columns.map(() => "---").join(" | ")} |`);
      for (const r of e.rows.slice(0, MD_ROWS)) out.push(`| ${r.map(mdCell).join(" | ")} |`);
      if (e.totalRows > MD_ROWS) out.push(``, `Mostrando ${MD_ROWS} de ${e.totalRows} linhas; o CSV do item traz ${Math.min(e.totalRows, MAX_ENTRY_ROWS)}.`);
      out.push(``);
    }
    if (e.caveats.length) out.push(`Ressalvas:`, ``, ...e.caveats.map((c) => `- ${c}`), ``);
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
