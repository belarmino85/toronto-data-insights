/**
 * Conferência dos números do texto final (P0-04). O texto é escrito pelo modelo e chega ao usuário
 * em fluxo; os números das consultas vêm do banco. Ao fim do turno, cada número citado no texto é
 * procurado entre os valores devolvidos pelas ferramentas do turno (e totais, diferenças, variações
 * e razões simples entre eles), com a tolerância do arredondamento exibido. O que não for achado
 * vira um aviso discreto na mensagem e entra no registro do turno: o texto não é reescrito.
 *
 * Funções puras, sem banco nem rede, para poderem ser testadas.
 */

import type { Lang } from "../i18n/index.ts";
import { NOTEBOOK_TOOLS } from "../notebook.ts";

export type NumberToken = {
  raw: string;
  /** leituras possíveis do número (separadores ambíguos geram duas); a primeira é a do idioma */
  values: number[];
  /** casas decimais exibidas em cada leitura (para a tolerância do arredondamento) */
  decimals: number[];
  percent: boolean;
  /** multiplicador por extenso (mil, milhões, k, M) */
  scale: number;
  /** precedido de "cerca de", "aproximadamente", "~" */
  approx: boolean;
};

const SCALE: Record<string, number> = {
  mil: 1e3,
  thousand: 1e3,
  mille: 1e3,
  k: 1e3,
  milhão: 1e6,
  milhões: 1e6,
  million: 1e6,
  millions: 1e6,
  bilhão: 1e9,
  bilhões: 1e9,
  billion: 1e9,
  milliard: 1e9,
  milliards: 1e9,
};

// Número com separadores de milhar (ponto, vírgula, espaço fino) e decimais, seguido de % ou escala.
const NUMBER =
  /(^|[^\p{L}\p{N}_.,\-/])(-?\d{1,3}(?:[.,   ]\d{3})+(?:[.,]\d+)?|-?\d+(?:[.,]\d+)?)(\s?%)?(?:\s?(mil|thousand|mille|k|milhão|milhões|million|millions|bilhão|bilhões|billion|milliards?)\b)?/giu;
const APPROX = /(cerca de|aproximadamente|perto de|quase|mais de|menos de|about|around|approximately|nearly|almost|over|under|environ|près de|presque|plus de|moins de|~|≈)\s*$/i;
const ID_BEFORE = /(ward|célula|cell|cellule|res\.?|resolução|resolution|top|h3)\s*$/i;
/** Inteiro que descreve o recorte ("25 wards", "24 meses"), não um resultado. */
const SCOPE_AFTER = /^\s*(wards?|meses|months|mois|anos|years|ans)\b/i;

function readings(s: string, lang: Lang): { values: number[]; decimals: number[] } {
  const t = s.replace(/[   ]/g, " ");
  const neg = t.startsWith("-");
  const body = neg ? t.slice(1) : t;
  const dots = (body.match(/\./g) ?? []).length;
  const commas = (body.match(/,/g) ?? []).length;
  const spaces = (body.match(/ /g) ?? []).length;
  const parse = (thousands: string | null, decimal: string | null) => {
    let x = body;
    if (thousands) x = x.split(thousands).join("");
    x = x.replace(/ /g, "");
    if (decimal) x = x.replace(decimal, ".");
    const v = Number(x);
    return Number.isFinite(v) ? (neg ? -v : v) : NaN;
  };
  const decimalsOf = (sep: string | null) => (sep && body.includes(sep) ? body.length - body.lastIndexOf(sep) - 1 : 0);
  if (dots && commas) {
    const dec = body.lastIndexOf(",") > body.lastIndexOf(".") ? "," : ".";
    const th = dec === "," ? "." : ",";
    return { values: [parse(th, dec)], decimals: [decimalsOf(dec)] };
  }
  const sep = dots ? "." : commas ? "," : null;
  const count = dots || commas;
  if (!sep) return { values: [parse(null, null)], decimals: [0] };
  if (count > 1 || spaces) return { values: [parse(sep, null)], decimals: [0] };
  // Um separador só: com exatamente 3 dígitos depois, pode ser milhar ou decimal.
  const after = body.length - body.indexOf(sep) - 1;
  const asDecimal = parse(null, sep);
  if (after !== 3) return { values: [asDecimal], decimals: [after] };
  const asThousands = parse(sep, null);
  const decimalSep = lang === "en" ? "." : ",";
  return sep === decimalSep ? { values: [asDecimal, asThousands], decimals: [3, 0] } : { values: [asThousands, asDecimal], decimals: [0, 3] };
}

/** Números citados num texto, sem anos, pequenos inteiros, identificadores e partes de data. */
export function extractNumbers(text: string, lang: Lang = "pt"): NumberToken[] {
  const out: NumberToken[] = [];
  const clean = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
  for (const m of clean.matchAll(NUMBER)) {
    const [, lead, num, pct, scaleWord] = m;
    const start = (m.index ?? 0) + lead.length;
    const end = start + num.length;
    const before = clean.slice(Math.max(0, start - 30), start);
    const next = clean.slice(end, end + 2);
    if (/^[-/]\d/.test(next)) continue; // 2025-01, 03/2025
    if (ID_BEFORE.test(before)) continue; // Ward 10, célula, top 5
    const { values, decimals } = readings(num, lang);
    const v = values[0];
    if (!Number.isFinite(v)) continue;
    const percent = Boolean(pct);
    const scale = scaleWord ? (SCALE[scaleWord.toLowerCase()] ?? 1) : 1;
    const plainInt = !percent && scale === 1 && decimals[0] === 0 && values.length === 1;
    if (plainInt && Math.abs(v) <= 12) continue; // meses, contagens pequenas, itens de lista
    if (plainInt && Math.abs(v) <= 100 && SCOPE_AFTER.test(clean.slice(end + (pct?.length ?? 0), end + 20))) continue;
    if (plainInt && v >= 1900 && v <= 2100) continue; // anos
    out.push({ raw: `${num}${pct ?? ""}${scaleWord ? ` ${scaleWord}` : ""}`.trim(), values, decimals, percent, scale, approx: APPROX.test(before) || scale > 1 });
  }
  return out;
}

const SKIP_KEYS = new Set(["elapsedMs", "downloadMs", "permutations", "seed", "toolCallId", "sql", "maxRows"]);
const NUMERIC_STRING = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;

/** Valores numéricos das saídas das ferramentas, com os totais de cada coluna das tabelas. */
export function collectFacts(outputs: unknown[], limit = 20_000): number[] {
  const facts: number[] = [];
  const walk = (v: unknown, depth: number) => {
    if (facts.length >= limit || depth > 8 || v === null || v === undefined) return;
    if (typeof v === "number") {
      if (Number.isFinite(v)) facts.push(v);
      return;
    }
    if (typeof v === "string") {
      if (v.length < 30 && NUMERIC_STRING.test(v.trim())) facts.push(Number(v));
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      // Totais por coluna de linhas-objeto: "ao todo, N registros"
      if (v.length > 1 && v.every((r) => r && typeof r === "object" && !Array.isArray(r))) {
        const sums = new Map<string, number>();
        for (const r of v as Record<string, unknown>[]) {
          for (const [k, x] of Object.entries(r)) {
            const n = typeof x === "number" ? x : typeof x === "string" && NUMERIC_STRING.test(x) ? Number(x) : NaN;
            if (Number.isFinite(n)) sums.set(k, (sums.get(k) ?? 0) + n);
          }
        }
        facts.push(...sums.values());
      }
      return;
    }
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!SKIP_KEYS.has(k)) walk(x, depth + 1);
    }
  };
  for (const o of outputs) walk(o, 0);
  return facts;
}

/** Diferenças, variações percentuais e razões entre pares (os cálculos que o texto costuma fazer). */
function derive(facts: number[], maxBase = 150): number[] {
  const base = [...new Set(facts.map((f) => Math.abs(f)))].filter((f) => f !== 0).sort((a, b) => b - a).slice(0, maxBase);
  const out: number[] = [];
  for (let i = 0; i < base.length; i++) {
    for (let j = 0; j < base.length; j++) {
      if (i === j) continue;
      const a = base[i];
      const b = base[j];
      out.push(a - b, ((a - b) / b) * 100, a / b, (a / b) * 100);
    }
  }
  return out;
}

function sortedAbs(values: number[]): Float64Array {
  return Float64Array.from(values.filter(Number.isFinite).map(Math.abs)).sort();
}

function hasNear(sorted: Float64Array, v: number, tol: number): boolean {
  let lo = 0;
  let hi = sorted.length;
  const target = v - tol;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length && sorted[lo] <= v + tol;
}

/** Um número do texto confere com algum valor (ou cálculo simples) das ferramentas. */
function grounded(token: NumberToken, direct: Float64Array, derived: Float64Array): boolean {
  for (const [i, raw] of token.values.entries()) {
    const v = Math.abs(raw * token.scale);
    const step = 0.5 * 10 ** -token.decimals[i] * token.scale;
    const tol = Math.max(step, token.approx ? v * 0.05 : 0, 1e-9);
    const candidates = token.percent ? [v, v / 100] : [v];
    for (const c of candidates) {
      const t = c === v ? tol : tol / 100;
      if (hasNear(direct, c, t) || hasNear(derived, c, t)) return true;
    }
  }
  return false;
}

export type GroundingReport = { checked: number; unmatched: string[]; causal: string[] };

// Linguagem de causa no texto final (regra 3 do AGENTS.md). Só verbos e locuções que afirmam que
// uma coisa produz outra; "devido a"/"due to" ficam de fora porque o texto os usa para explicar
// registros excluídos. Frases com negação ("não indica causa") não contam.
const CAUSAL_OUT: Record<Lang, RegExp> = {
  pt: /\b(causa(?:m|ram|ria|riam|ou)?|provoca(?:m|ram|ria|riam|ou)?|ocasiona(?:m|ram|ou)?|(?:leva|levam|levou|levaram) (?:a|ao|à) (?:mais|menos|aumento|queda|redução)|resulta(?:m|ram|ou)? em (?:mais|menos|aumento|queda|redução)|(?:é|são) responsáve(?:l|is) por|por causa d[eoa]s?|graças a[os]?)\b/giu,
  en: /\b(cause[sd]?|causing|leads? to|led to|results? in|resulted in|because of|drives|drove|(?:is|are) responsible for|thanks to)\b/giu,
  fr: /(?<![\p{L}])(cause(?:nt)?|causée?s?|provoque(?:nt)?|provoquée?s?|entraîne(?:nt)?|entraînée?s?|à cause d(?:e|u|es)|grâce à|(?:est|sont) responsables? de)(?![\p{L}])/giu,
};
const NEGATION: Record<Lang, RegExp> = {
  pt: /\b(não|nem|sem|nunca|jamais)\b/iu,
  en: /\b(not|no|never|without|cannot|can't|doesn't|don't|isn't|aren't)\b/iu,
  fr: /(?<![\p{L}])(ne|n'|pas|jamais|sans|aucune?)(?![\p{L}])/iu,
};

/** Termos de causa em frases afirmativas do texto (sem trechos de código). */
export function causalTerms(text: string, lang: Lang = "pt"): string[] {
  const plain = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
  const found = new Set<string>();
  for (const sentence of plain.split(/(?<=[.!?;:])\s+|\n+/)) {
    if (NEGATION[lang].test(sentence)) continue;
    for (const m of sentence.matchAll(CAUSAL_OUT[lang])) found.add(m[1].toLowerCase());
  }
  return [...found];
}

/**
 * Confere os números do texto contra as saídas das ferramentas. `allowed` traz números que podem
 * aparecer sem vir de consulta (os da própria pergunta, por exemplo).
 */
export function checkGrounding(text: string, outputs: unknown[], lang: Lang = "pt", allowed: string = ""): GroundingReport {
  const tokens = extractNumbers(text, lang);
  if (!tokens.length) return { checked: 0, unmatched: [], causal: [] };
  const facts = [...collectFacts(outputs), ...extractNumbers(allowed, lang).flatMap((t) => t.values.map((v) => v * t.scale))];
  const direct = sortedAbs(facts);
  const derived = sortedAbs(derive(facts));
  const unmatched = tokens.filter((t) => !grounded(t, direct, derived)).map((t) => t.raw);
  return { checked: tokens.length, unmatched: [...new Set(unmatched)], causal: [] };
}

type StreamPart = { type: string; text?: string; toolName?: string; output?: unknown };

/** Acompanha o turno: texto do último passo e saídas de todas as ferramentas. */
export class GroundingRecorder {
  private text = "";
  private outputs: unknown[] = [];
  private dataTools = 0;

  observe(part: StreamPart): void {
    if (part.type === "start-step") this.text = "";
    else if (part.type === "text-delta" && part.text) this.text += part.text;
    else if (part.type === "tool-result") {
      this.outputs.push(part.output);
      if ((NOTEBOOK_TOOLS as readonly string[]).includes(part.toolName ?? "")) this.dataTools++;
    }
  }

  /**
   * null quando não houve texto. Números só são conferidos quando o turno consultou dados; a
   * linguagem de causa, em qualquer resposta.
   */
  report(question: string, lang: Lang): GroundingReport | null {
    if (!this.text.trim()) return null;
    const causal = causalTerms(this.text, lang);
    if (!this.dataTools) return { checked: 0, unmatched: [], causal };
    return { ...checkGrounding(this.text, this.outputs, lang, question), causal };
  }
}
