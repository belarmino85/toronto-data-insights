import { tr, type Lang } from "../i18n/index.ts";
/**
 * Recorte do estudo: região (ward) e período escolhidos no topo da tela e aplicados a todas as
 * consultas. O valor vem do navegador, então é validado aqui contra o catálogo antes de uso.
 * Regra: o que a pergunta pede explicitamente (a ferramenta já recebeu ward/from/to) prevalece;
 * o recorte só preenche o que faltou.
 */

export type Recorte = { ward?: string; from?: string; to?: string };

/** Eixos de um dataset que o recorte pode usar. */
export type DatasetAxes = { located: boolean; timed: boolean };

const PERIOD = /^\d{4}(-\d{2}(-\d{2})?)?$/;

/** Ferramentas prontas que aceitam ward, from e to no topo da entrada. */
export const SCOPED_TOOLS = ["rank_by", "trend_over_time", "show_on_map", "show_points", "kpi_summary"] as const;

/** Valida o recorte enviado pelo navegador. Campo inválido é descartado; recorte vazio vira null. */
export function parseRecorte(raw: unknown, wards: readonly string[]): Recorte | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: Recorte = {};
  if (typeof r.ward === "string" && wards.includes(r.ward)) out.ward = r.ward;
  if (typeof r.from === "string" && PERIOD.test(r.from)) out.from = r.from;
  if (typeof r.to === "string" && PERIOD.test(r.to)) out.to = r.to;
  if (out.from && out.to && out.from.slice(0, 4) > out.to.slice(0, 4)) return out.ward ? { ward: out.ward } : null;
  return out.ward || out.from || out.to ? out : null;
}

type Input = Record<string, unknown>;
type Filter = { column?: unknown };

/**
 * Preenche ward e período ausentes na entrada de uma ferramenta. Fonte sem localização ignora a
 * região e fonte sem data ignora o período, para não transformar o recorte em erro.
 */
export function applyRecorte(tool: string, input: Input, r: Recorte | null, axes: (dataset: string) => DatasetAxes | undefined): Input {
  if (!r || !input || typeof input !== "object") return input;
  const ax = typeof input.dataset === "string" ? axes(input.dataset) : undefined;
  if (!ax) return input;
  const out: Input = { ...input };

  if ((SCOPED_TOOLS as readonly string[]).includes(tool)) {
    if (r.ward && ax.located && out.ward === undefined) out.ward = r.ward;
    if (ax.timed && out.from === undefined && out.to === undefined && (r.from || r.to)) {
      if (r.from) out.from = r.from;
      if (r.to) out.to = r.to;
    }
    return out;
  }

  if (tool === "query_data") {
    const filters = Array.isArray(out.filters) ? (out.filters as Filter[]) : [];
    if (r.ward && ax.located && !filters.some((f) => f.column === "ward")) {
      out.filters = [...filters, { column: "ward", op: "eq", value: r.ward }];
    }
    if (ax.timed && out.from === undefined && out.to === undefined && (r.from || r.to)) {
      if (r.from) out.from = r.from;
      if (r.to) out.to = r.to;
    }
    // A outra fonte do cruzamento segue o mesmo período, para as duas falarem do mesmo tempo.
    const cross = out.cross as Input | undefined;
    const cax = cross && typeof cross.dataset === "string" ? axes(cross.dataset) : undefined;
    if (cross && cax?.timed && cross.from === undefined && cross.to === undefined && (r.from || r.to)) {
      out.cross = { ...cross, ...(r.from ? { from: r.from } : {}), ...(r.to ? { to: r.to } : {}) };
    }
    return out;
  }
  return input;
}

/** Texto do recorte para a tela e para o modelo. */
export function describeRecorte(r: Recorte | null, wardName?: (ward: string) => string | null, lang: Lang = "pt"): string {
  if (!r) return tr(lang, "Toda a cidade · todo o período");
  const name = r.ward ? wardName?.(r.ward) : null;
  const where = r.ward ? `Ward ${r.ward}${name ? ` (${name})` : ""}` : tr(lang, "Toda a cidade");
  let when = tr(lang, "todo o período");
  if (r.from && r.to) when = r.from === r.to ? r.from : tr(lang, "{de} a {ate}", { de: r.from, ate: r.to });
  else if (r.from) when = tr(lang, "desde {de}", { de: r.from });
  else if (r.to) when = tr(lang, "até {ate}", { ate: r.to });
  return `${where} · ${when}`;
}

/** Nota acrescentada às instruções do modelo quando há recorte. */
export function recorteInstruction(r: Recorte | null, wardName?: (ward: string) => string | null): string {
  if (!r) return "";
  return (
    `\n\n## Recorte do estudo\n\nO usuário fixou o recorte: ${describeRecorte(r, wardName)}. ` +
    "As ferramentas aplicam esse recorte sozinhas quando você não informa ward, from ou to: não os preencha por conta própria. " +
    "Só informe outro ward ou período se a pergunta pedir explicitamente, e diga na resposta que saiu do recorte. " +
    "Ao descrever resultados, mencione o recorte."
  );
}
