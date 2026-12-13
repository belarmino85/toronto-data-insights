/**
 * Esquema dos eventos de produto (Roadmap P1-10). Cada evento sai numa linha JSON do log do
 * servidor (custo zero: fica nos logs da Vercel), com versão, nome e campos fixos, para que uma
 * contagem semanal (taxa de "útil", violações de grounding, custo por turno) não dependa de ler
 * texto livre. Nada de conteúdo da pergunta: só tamanhos, contagens e códigos.
 */

export const FEEDBACK_REASONS = ["numero_errado", "nao_respondeu", "fonte_errada", "confuso", "outro"] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

export type ProductEvent =
  | {
      evt: "chat_turn";
      turn: string;
      lang: string;
      /** do recebimento do pedido ao fim da resposta */
      latencyMs: number;
      /** modelos que responderam nos passos, na ordem */
      models: string[];
      stage: string;
      verdict: string | null;
      tools: string[];
      queries: number;
      paid: boolean;
      steps: number;
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens: number;
      costUsd: number;
      numbersChecked: number;
      numbersUnmatched: number;
      causalTerms: number;
    }
  | { evt: "feedback"; turn: string; useful: boolean; reason: FeedbackReason | null };

export const EVENT_VERSION = 1;

export function eventLine(e: ProductEvent, now = Date.now()): string {
  return JSON.stringify({ v: EVENT_VERSION, at: new Date(now).toISOString(), ...e });
}

export function logEvent(e: ProductEvent): void {
  console.info(eventLine(e));
}

/** Identificador curto de um turno: liga o retorno do usuário ao evento do turno. */
export function turnId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

export type FeedbackInput = { turn: string; useful: boolean; reason: FeedbackReason | null };

/** Valida o corpo de /api/feedback; null quando não vale. */
export function parseFeedback(body: unknown): FeedbackInput | null {
  const b = body as { turn?: unknown; useful?: unknown; reason?: unknown } | null;
  if (!b || typeof b.turn !== "string" || !/^[a-f0-9]{16}$/.test(b.turn) || typeof b.useful !== "boolean") return null;
  const reason = b.reason == null ? null : (FEEDBACK_REASONS as readonly unknown[]).includes(b.reason) ? (b.reason as FeedbackReason) : undefined;
  if (reason === undefined || (b.useful && reason)) return null;
  return { turn: b.turn, useful: b.useful, reason };
}

// ---------------------------------------------------------------- resumo

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

export type EventSummary = {
  turns: number;
  costUsd: number;
  /** turnos em que mais de um modelo respondeu (reserva ou perfil rápido) */
  multiModelTurns: number;
  latencyMs: { p50: number | null; p90: number | null };
  stepsP50: number | null;
  groundingViolations: number;
  byVerdict: Record<string, { turns: number; costUsd: number; useful: number; notUseful: number }>;
  feedback: { useful: number; notUseful: number; reasons: Record<string, number> };
};

/**
 * Resumo dos eventos (P1-10): custo, latência, violações e retorno por veredito. Lê linhas de log
 * (JSON por linha; o resto é ignorado), o que serve tanto para logs exportados quanto para a saída
 * de `vercel logs`.
 */
export function summarizeEvents(lines: Iterable<string>): EventSummary {
  const turns = new Map<string, { verdict: string }>();
  const out: EventSummary = {
    turns: 0,
    costUsd: 0,
    multiModelTurns: 0,
    latencyMs: { p50: null, p90: null },
    stepsP50: null,
    groundingViolations: 0,
    byVerdict: {},
    feedback: { useful: 0, notUseful: 0, reasons: {} },
  };
  const latency: number[] = [];
  const steps: number[] = [];
  const fb: { turn: string; useful: boolean; reason: string | null }[] = [];
  const slot = (v: string) => (out.byVerdict[v] ??= { turns: 0, costUsd: 0, useful: 0, notUseful: 0 });
  for (const line of lines) {
    const at = line.indexOf("{");
    if (at < 0) continue;
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(line.slice(at));
    } catch {
      continue;
    }
    if (e.evt === "chat_turn") {
      const verdict = typeof e.verdict === "string" ? e.verdict : "sem_triagem";
      const cost = typeof e.costUsd === "number" ? e.costUsd : 0;
      out.turns++;
      out.costUsd += cost;
      if (Array.isArray(e.models) && e.models.length > 1) out.multiModelTurns++;
      if (typeof e.latencyMs === "number") latency.push(e.latencyMs);
      if (typeof e.steps === "number") steps.push(e.steps);
      if (Number(e.numbersUnmatched) > 0 || Number(e.causalTerms) > 0) out.groundingViolations++;
      const s = slot(verdict);
      s.turns++;
      s.costUsd += cost;
      if (typeof e.turn === "string") turns.set(e.turn, { verdict });
    } else if (e.evt === "feedback" && typeof e.turn === "string" && typeof e.useful === "boolean") {
      fb.push({ turn: e.turn, useful: e.useful, reason: typeof e.reason === "string" ? e.reason : null });
    }
  }
  for (const f of fb) {
    const s = slot(turns.get(f.turn)?.verdict ?? "sem_turno");
    if (f.useful) {
      out.feedback.useful++;
      s.useful++;
    } else {
      out.feedback.notUseful++;
      s.notUseful++;
      if (f.reason) out.feedback.reasons[f.reason] = (out.feedback.reasons[f.reason] ?? 0) + 1;
    }
  }
  out.costUsd = Math.round(out.costUsd * 1e6) / 1e6;
  out.latencyMs = { p50: quantile(latency, 0.5), p90: quantile(latency, 0.9) };
  out.stepsP50 = quantile(steps, 0.5);
  return out;
}
