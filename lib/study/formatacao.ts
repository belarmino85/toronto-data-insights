/**
 * Formatação condicional da aba Dados: regras por coluna que pintam células sem mudar o valor
 * mostrado. Escala, barra e divergente usam os limites da coluna inteira sob o filtro atual (perfil
 * do servidor), não só da página: a mesma cor significa o mesmo valor em todas as páginas.
 * As cores são camadas translúcidas sobre o fundo, para valer nos temas claro e escuro; o texto
 * segue na cor de texto e o valor continua escrito, então a cor nunca é a única pista.
 * Funções puras, usadas no navegador e nos testes.
 */

import { LOCALE, m, tr, type Lang } from "../i18n/index.ts";
import type { Kind } from "../queries/tabela.ts";

export const TIPOS = ["escala", "barra", "divergente", "destaque"] as const;
export type Tipo = (typeof TIPOS)[number];
export const TIPO_LABEL: Record<Tipo, string> = {
  escala: m("Escala de cor"),
  barra: m("Barra na célula"),
  divergente: m("Acima e abaixo de um centro"),
  destaque: m("Destacar por regra"),
};

export const DESTAQUE_OPS = ["gt", "gte", "lt", "lte", "between", "eq", "ne", "contains", "empty", "not_empty"] as const;
export type DestaqueOp = (typeof DESTAQUE_OPS)[number];
export const DESTAQUE_LABEL: Record<DestaqueOp, string> = {
  gt: m("maior que"),
  gte: m("maior ou igual a"),
  lt: m("menor que"),
  lte: m("menor ou igual a"),
  between: m("entre"),
  eq: m("igual a"),
  ne: m("diferente de"),
  contains: m("contém"),
  empty: m("está vazio"),
  not_empty: m("está preenchido"),
};
const NUM_OPS: readonly DestaqueOp[] = ["gt", "gte", "lt", "lte", "between"];

export const CORES = ["atencao", "negativo", "positivo", "neutro"] as const;
export type Cor = (typeof CORES)[number];
export const COR_LABEL: Record<Cor, string> = { atencao: m("Âmbar"), negativo: m("Vermelho"), positivo: m("Verde"), neutro: m("Azul") };
const COR_RGB: Record<Cor, string> = { atencao: "245, 158, 11", negativo: "220, 38, 38", positivo: "22, 163, 74", neutro: "37, 99, 235" };

const SEQ = "37, 99, 235";
const ABAIXO = "234, 88, 12";
const MAX_ALPHA = 0.45;
export const MAX_REGRAS = 10;

export type Regra = {
  id: string;
  column: string;
  tipo: Tipo;
  /** divergente: "mediana", "media" ou um número */
  centro?: "mediana" | "media" | number;
  op?: DestaqueOp;
  value?: string;
  value2?: string;
  cor?: Cor;
};

/** Limites da coluna sob o filtro atual (perfil). */
export type Limites = { min: number | null; max: number | null; mediana?: number | null; media?: number | null };

export type Estilo = { background?: string; barra?: { de: number; ate: number; cor: string }; titulo?: string };

/** Tipos de regra que fazem sentido para o tipo da coluna. */
export function tiposPara(kind: Kind): Tipo[] {
  return kind === "num" ? [...TIPOS] : ["destaque"];
}

export function opsPara(kind: Kind): DestaqueOp[] {
  if (kind === "num" || kind === "date") return [...DESTAQUE_OPS];
  return DESTAQUE_OPS.filter((o) => !NUM_OPS.includes(o));
}

/** As regras guardadas no navegador, descartando o que não tem o formato esperado. */
export function parseRegras(raw: unknown): Regra[] {
  if (!Array.isArray(raw)) return [];
  const out: Regra[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    if (typeof x.id !== "string" || typeof x.column !== "string" || !(TIPOS as readonly string[]).includes(String(x.tipo))) continue;
    const regra: Regra = { id: x.id.slice(0, 40), column: x.column.slice(0, 120), tipo: x.tipo as Tipo };
    if (regra.tipo === "divergente") regra.centro = x.centro === "media" ? "media" : typeof x.centro === "number" && Number.isFinite(x.centro) ? x.centro : "mediana";
    if (regra.tipo === "destaque") {
      if (!(DESTAQUE_OPS as readonly string[]).includes(String(x.op))) continue;
      regra.op = x.op as DestaqueOp;
      if (typeof x.value === "string") regra.value = x.value.slice(0, 200);
      if (typeof x.value2 === "string") regra.value2 = x.value2.slice(0, 200);
      regra.cor = (CORES as readonly string[]).includes(String(x.cor)) ? (x.cor as Cor) : "atencao";
    }
    out.push(regra);
    if (out.length === MAX_REGRAS) break;
  }
  return out;
}

const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const alpha = (t: number) => (0.06 + Math.max(0, Math.min(1, t)) * (MAX_ALPHA - 0.06)).toFixed(3);

/** Se o valor atende à regra de destaque. Números comparam como número; datas, pelo texto ISO. */
export function atende(r: Regra, value: unknown, kind: Kind): boolean {
  const empty = value === null || value === undefined || String(value).trim() === "";
  if (r.op === "empty") return empty;
  if (r.op === "not_empty") return !empty;
  if (empty || r.value === undefined || r.value === "") return false;
  if (r.op === "contains") return String(value).toLowerCase().includes(r.value.toLowerCase());
  if (r.op === "eq" || r.op === "ne") {
    const same = kind === "num" ? toNum(value) === toNum(r.value) : String(value).toLowerCase() === r.value.toLowerCase();
    return r.op === "eq" ? same : !same;
  }
  const cmp = (a: unknown, b: string): number | null => {
    if (kind === "num") {
      const x = toNum(a);
      const y = toNum(b);
      return x === null || y === null ? null : x - y;
    }
    return String(a).localeCompare(b);
  };
  if (r.op === "between") {
    if (r.value2 === undefined || r.value2 === "") return false;
    const [lo, hi] = kind === "num" ? [r.value, r.value2].sort((a, b) => (toNum(a) ?? 0) - (toNum(b) ?? 0)) : [r.value, r.value2].sort();
    const a = cmp(value, lo);
    const b = cmp(value, hi);
    return a !== null && b !== null && a >= 0 && b <= 0;
  }
  const c = cmp(value, r.value);
  if (c === null) return false;
  return r.op === "gt" ? c > 0 : r.op === "gte" ? c >= 0 : r.op === "lt" ? c < 0 : c <= 0;
}

/**
 * Estilo de uma célula pelas regras da coluna, na ordem: escala ou divergente pintam o fundo, a
 * barra desenha por baixo do valor e o destaque, se atendido, tem a última palavra no fundo.
 */
export function estilo(regras: readonly Regra[], column: string, kind: Kind, value: unknown, lim: Limites | undefined, lang: Lang = "pt"): Estilo {
  const out: Estilo = {};
  const titulos: string[] = [];
  for (const r of regras) {
    if (r.column !== column) continue;
    if (r.tipo === "destaque") {
      if (atende(r, value, kind)) {
        out.background = `rgba(${COR_RGB[r.cor ?? "atencao"]}, 0.32)`;
        titulos.push(`${tr(lang, "Destaque:")} ${tr(lang, DESTAQUE_LABEL[r.op!])}${r.op === "empty" || r.op === "not_empty" ? "" : ` ${r.value}${r.op === "between" ? ` ${tr(lang, "e")} ${r.value2}` : ""}`}`);
      }
      continue;
    }
    const v = toNum(value);
    if (v === null || !lim || lim.min === null || lim.max === null) continue;
    const { min, max } = lim;
    const span = max - min;
    if (r.tipo === "escala") {
      out.background = `rgba(${SEQ}, ${alpha(span > 0 ? (v - min) / span : 1)})`;
    } else if (r.tipo === "barra") {
      // barras partem do zero (faixa sempre inclui o zero), como em qualquer gráfico de barras
      const lo = Math.min(min, 0);
      const hi = Math.max(max, 0);
      const pos = (x: number) => (hi > lo ? ((x - lo) / (hi - lo)) * 100 : 0);
      const z = pos(0);
      const p = pos(v);
      out.barra = v >= 0 ? { de: z, ate: p, cor: `rgba(${SEQ}, 0.35)` } : { de: p, ate: z, cor: `rgba(${ABAIXO}, 0.35)` };
    } else if (r.tipo === "divergente") {
      const c = r.centro === "media" ? lim.media : r.centro === "mediana" || r.centro === undefined ? lim.mediana : r.centro;
      if (c === null || c === undefined) continue;
      const reach = v >= c ? max - c : c - min;
      const t = reach > 0 ? Math.abs(v - c) / reach : 0;
      out.background = `rgba(${v >= c ? SEQ : ABAIXO}, ${t < 0.02 ? "0" : alpha(t)})`;
      titulos.push(tr(lang, v >= c ? "Acima do centro ({centro})" : "Abaixo do centro ({centro})", { centro: typeof c === "number" ? c.toLocaleString(LOCALE[lang]) : String(c) }));
    }
  }
  if (titulos.length) out.titulo = titulos.join("; ");
  return out;
}

/** Colunas que precisam dos limites do perfil (escala, barra, divergente). */
export function colunasComLimites(regras: readonly Regra[]): string[] {
  return [...new Set(regras.filter((r) => r.tipo !== "destaque").map((r) => r.column))];
}
