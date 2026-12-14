import { m, tr, type Vars } from "../i18n/index.ts";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Contexto entre perguntas (estudo de jornada, fases A e C).
 *
 * O navegador guarda a conversa para exibir, mas o servidor não confia nela: qualquer cliente
 * pode forjar mensagens de sistema, resultados de ferramentas ou respostas. Ao fim de cada turno
 * o servidor monta um resumo compacto (pergunta, resposta, ficha da pesquisa, amostra dos
 * resultados), assina com HMAC e devolve como metadado da mensagem. Na pergunta seguinte, só os
 * resumos com assinatura válida voltam ao modelo. Isso protege contra injeção pelo histórico e
 * troca dezenas de KB de histórico por poucos KB de ficha.
 */

export const MAX_QUESTION_CHARS = 1000;
/** Turnos anteriores que voltam ao modelo. */
export const MAX_CONTEXT_TURNS = 4;
const MAX_ANSWER_CHARS = 1200;
const MAX_RESULTS = 3;
const MAX_ROWS = 8;
const MAX_TOKEN_BYTES = 12_000;

/** Ficha da pesquisa: o que a triagem registrou sobre a pergunta. */
export type ResearchBrief = {
  question_type?: string;
  datasets?: string[];
  uses?: { dataset: string; kind: string; name: string; role?: string }[];
  filters?: { dataset: string; dimension: string; value: string }[];
  period?: { from?: string; to?: string };
  period_datasets?: string[];
  time_grain?: string;
  crossing?: string;
  measure?: string;
};

export type ResultDigest = {
  tool: string;
  /** SQL ou argumentos da ferramenta, encurtados */
  query: string;
  columns?: string[];
  rows?: Record<string, unknown>[];
  rowCount?: number;
};

export type TurnSummary = {
  v: 1;
  /** pergunta do usuário */
  q: string;
  /** texto final da resposta */
  a: string;
  brief?: ResearchBrief;
  verdict?: string;
  /** datasets cujo dicionário foi consultado */
  catalog?: string[];
  results: ResultDigest[];
  /**
   * Seleção ativa de wards (ex.: os 3 de um ranking), para a continuação ("consolide num mapa")
   * usar os mesmos wards em vez de refazer o ranking.
   */
  selection?: { wards: string[]; from: string };
  /** momento da assinatura (ms) */
  t: number;
};

// ---------------------------------------------------------------- entrada

export type SanitizedInput =
  | { ok: true; question: string; history: TurnSummary[] }
  | { ok: false; status: number; error: string; vars?: Vars };

type LooseMessage = { role?: unknown; parts?: unknown; metadata?: unknown };

/**
 * Valida o corpo enviado pelo navegador: a última mensagem é do usuário e só tem texto, com até
 * MAX_QUESTION_CHARS; das anteriores só se aproveitam os resumos assinados. Mensagens de sistema,
 * arquivos, imagens e resultados de ferramentas vindos do cliente são ignorados ou recusados.
 */
export function sanitizeInput(messages: unknown, secret: string | null, now = Date.now()): SanitizedInput {
  if (!Array.isArray(messages) || messages.length === 0) return { ok: false, status: 400, error: m("Nenhuma mensagem.") };
  const last = messages[messages.length - 1] as LooseMessage;
  if (last?.role !== "user" || !Array.isArray(last.parts)) return { ok: false, status: 400, error: m("A última mensagem precisa ser do usuário.") };
  const parts = last.parts as { type?: unknown; text?: unknown }[];
  if (parts.some((p) => p?.type !== "text")) {
    return { ok: false, status: 415, error: m("Este chat aceita só texto: arquivos e imagens não são enviados.") };
  }
  const question = normalizeText(parts.map((p) => String(p.text ?? "")).join(" "));
  if (!question) return { ok: false, status: 400, error: m("Pergunta vazia.") };
  if (question.length > MAX_QUESTION_CHARS) {
    return { ok: false, status: 413, error: tr("pt", "Pergunta longa demais: até {n} caracteres.", { n: MAX_QUESTION_CHARS }), vars: { n: MAX_QUESTION_CHARS } };
  }
  const history: TurnSummary[] = [];
  if (secret) {
    for (const m of messages.slice(0, -1) as LooseMessage[]) {
      if (m?.role !== "assistant") continue;
      const token = (m.metadata as { ctx?: unknown } | undefined)?.ctx;
      const summary = typeof token === "string" ? verifyContext(token, secret, now) : null;
      if (summary) history.push(summary);
    }
  }
  return { ok: true, question, history: history.slice(-MAX_CONTEXT_TURNS) };
}

/** Remove caracteres de controle e colapsa espaços. */
export function normalizeText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g, "").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- assinatura

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");
const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(payload).digest("base64url");

/** Validade de um resumo: conversas mais antigas recomeçam do zero. */
export const CONTEXT_TTL_MS = 24 * 60 * 60 * 1000;

export function signContext(summary: TurnSummary, secret: string): string {
  const payload = b64(JSON.stringify(summary));
  return `${payload}.${mac(payload, secret)}`;
}

export function verifyContext(token: string, secret: string, now = Date.now()): TurnSummary | null {
  if (token.length > MAX_TOKEN_BYTES * 2) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(mac(payload, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const s = JSON.parse(unb64(payload)) as TurnSummary;
    if (s.v !== 1 || typeof s.q !== "string" || now - s.t > CONTEXT_TTL_MS) return null;
    return s;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- registro do turno

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

type StreamPart = { type: string; text?: string; toolName?: string; input?: unknown; output?: unknown };

/** Acompanha as partes do stream de um turno e monta o resumo ao final. */
export class TurnRecorder {
  private text = "";
  private brief?: ResearchBrief;
  private verdict?: string;
  private catalog = new Set<string>();
  private results: ResultDigest[] = [];
  /** consultas sobre colunas (query_data, run_query) feitas neste turno */
  queries = 0;
  /** última consulta do turno (ferramenta e entrada), base das sugestões */
  lastQuery?: { tool: string; input: Record<string, unknown> };
  private selection?: TurnSummary["selection"];
  /** o turno comparou wards em contagem bruta (rank_by por ward sem normalize): sugere "Por km²" */
  rawWardCount = false;
  /** ferramentas chamadas no turno, na ordem e sem repetição (evento chat_turn) */
  readonly tools: string[] = [];

  get verdictCode(): string | null {
    return this.verdict ?? null;
  }

  private readonly question: string;

  constructor(question: string) {
    this.question = question;
  }

  observe(part: StreamPart): void {
    if (part.type === "text-delta" && part.text) {
      this.text += part.text;
      return;
    }
    if (part.type === "start-step") {
      // Só o texto do último passo é a resposta; narrações intermediárias ficam de fora.
      this.text = "";
      return;
    }
    if (part.type !== "tool-result" || !part.toolName) return;
    if (!this.tools.includes(part.toolName)) this.tools.push(part.toolName);
    const input = (part.input ?? {}) as Record<string, unknown>;
    const output = (part.output ?? {}) as Record<string, unknown>;
    switch (part.toolName) {
      case "triage_verdict":
        this.brief = pickBrief(input);
        this.verdict = typeof output.verdict === "string" ? output.verdict : undefined;
        break;
      case "describe_catalog":
        for (const d of (input.datasets as string[] | undefined) ?? []) this.catalog.add(d);
        break;
      case "suggest_next_steps":
        break;
      default:
        if (part.toolName === "run_query" || part.toolName === "query_data") this.queries++;
        if (part.toolName === "rank_by" && input.by === "ward" && (input.normalize ?? "none") === "none") this.rawWardCount = true;
        this.noteSelection(part.toolName, input, output);
        this.lastQuery = { tool: part.toolName, input };
        this.results.push(digest(part.toolName, input, output));
        if (this.results.length > MAX_RESULTS) this.results.shift();
    }
  }

  /** Seleção explícita (`wards`) ou o topo curto de um ranking por ward. A mais recente vale. */
  private noteSelection(tool: string, input: Record<string, unknown>, output: Record<string, unknown>) {
    if (tool !== "rank_by" && tool !== "show_on_map" && tool !== "show_points") return;
    const from = `${tool} ${typeof input.dataset === "string" ? input.dataset : ""}`.trim();
    const explicit = Array.isArray(input.wards) ? input.wards.filter((w): w is string => typeof w === "string") : [];
    if (explicit.length) {
      this.selection = { wards: explicit.slice(0, 25), from };
      return;
    }
    const rows = Array.isArray(output.rows) ? (output.rows as { key?: unknown }[]) : [];
    if (tool === "rank_by" && input.by === "ward" && rows.length > 0 && rows.length <= 10) {
      this.selection = { wards: rows.map((r) => String(r.key)), from };
    }
  }

  summary(now = Date.now()): TurnSummary {
    return {
      v: 1,
      q: this.question,
      a: clip(this.text.trim(), MAX_ANSWER_CHARS),
      brief: this.brief,
      verdict: this.verdict,
      catalog: this.catalog.size ? [...this.catalog] : undefined,
      results: this.results,
      selection: this.selection,
      t: now,
    };
  }
}

function pickBrief(input: Record<string, unknown>): ResearchBrief {
  const keys = ["question_type", "datasets", "uses", "filters", "period", "period_datasets", "time_grain", "crossing", "measure"] as const;
  const out: Record<string, unknown> = {};
  for (const k of keys) if (input[k] !== undefined) out[k] = input[k];
  return out as ResearchBrief;
}

export function digest(tool: string, input: Record<string, unknown>, output: Record<string, unknown>): ResultDigest {
  const rows = Array.isArray(output.rows) ? (output.rows as Record<string, unknown>[]) : undefined;
  const query = typeof input.sql === "string" ? input.sql : JSON.stringify(input);
  return {
    tool,
    query: clip(query.replace(/\s+/g, " "), 600),
    columns: Array.isArray(output.columns) ? (output.columns as string[]) : undefined,
    rows: rows?.slice(0, MAX_ROWS),
    rowCount: rows?.length,
  };
}

// ---------------------------------------------------------------- volta ao modelo

/** Texto de um turno anterior para o modelo: resposta, ficha e amostra dos resultados. */
export function renderTurn(s: TurnSummary): string {
  const lines = [`Resposta dada: ${s.a || "(sem texto)"}`];
  if (s.brief) lines.push(`Ficha da pesquisa (triagem ${s.verdict ?? "?"}): ${JSON.stringify(s.brief)}`);
  if (s.catalog?.length) lines.push(`Dicionário já consultado: ${s.catalog.join(", ")}`);
  if (s.selection?.wards.length) lines.push(`Seleção ativa: wards ${s.selection.wards.join(", ")} (de ${s.selection.from}). Para continuar sobre "esses wards", passe exatamente essa lista em \`wards\`.`);
  for (const r of s.results) {
    const sample = r.rows?.length ? ` Primeiras linhas: ${JSON.stringify(r.rows)}` : "";
    lines.push(`Resultado de ${r.tool} (${r.rowCount ?? 0} linhas): ${r.query}.${sample}`);
  }
  return lines.join("\n");
}

/** Histórico para o modelo: pares pergunta e resumo dos turnos verificados, e a pergunta atual. */
export function modelHistory(history: TurnSummary[], question: string) {
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  for (const s of history) {
    messages.push({ role: "user", content: s.q });
    messages.push({ role: "assistant", content: renderTurn(s) });
  }
  messages.push({ role: "user", content: question });
  return messages;
}

/** Estado da pesquisa (estudo, seção 4.1): sem turnos anteriores é início; com eles, continuação. */
export function researchStage(history: TurnSummary[]): "inicio" | "continuacao" {
  return history.length ? "continuacao" : "inicio";
}
