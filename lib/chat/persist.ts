/**
 * Conversa guardada no navegador (Roadmap P1-07): recarregar a página não apaga a conversa. Fica
 * só neste navegador (nada no servidor); os resumos assinados dentro dela vencem em 24 h, então a
 * conversa guardada também. Funções puras: o componente só lê e grava o localStorage.
 */

export const CONVERSATION_KEY = "conversa";
export const CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGES = 30;
/** Limite do que vai para o localStorage (o navegador costuma dar 5 MB por site). */
export const MAX_SAVED_BYTES = 1_500_000;

type Msg = { id: string; role: string; parts: unknown[]; metadata?: unknown };

export type Saved<M> = { v: 1; t: number; messages: M[] };

/** O que gravar: as últimas mensagens, começando numa pergunta, dentro do limite de tamanho. */
export function toSave<M extends Msg>(messages: M[], now = Date.now(), maxBytes = MAX_SAVED_BYTES): string | null {
  let kept = messages.slice(-MAX_MESSAGES);
  const startAtUser = () => {
    while (kept.length && kept[0].role !== "user") kept = kept.slice(1);
  };
  startAtUser();
  while (kept.length) {
    const text = JSON.stringify({ v: 1, t: now, messages: kept } satisfies Saved<M>);
    if (text.length <= maxBytes) return text;
    kept = kept.slice(1);
    startAtUser();
  }
  return null;
}

/** Conversa guardada, se existir, for deste formato e não tiver vencido. */
export function fromSaved<M extends Msg>(raw: string | null, now = Date.now()): M[] {
  if (!raw) return [];
  try {
    const s = JSON.parse(raw) as Partial<Saved<M>>;
    if (s.v !== 1 || typeof s.t !== "number" || now - s.t > CONVERSATION_TTL_MS || !Array.isArray(s.messages)) return [];
    return s.messages.filter(
      (m): m is M =>
        Boolean(m) && typeof m.id === "string" && (m.role === "user" || m.role === "assistant") && Array.isArray(m.parts),
    );
  } catch {
    return [];
  }
}

/** Etapas do estudo (PRD, jornada): decididas por regras sobre o que já aconteceu, não pelo modelo. */
export const STEPS = ["descobrir", "consultar", "cruzar", "testar", "sintetizar"] as const;
export type Step = (typeof STEPS)[number];

const DATA_TOOLS = new Set(["query_data", "run_query", "rank_by", "trend_over_time", "kpi_summary", "show_on_map", "show_points"]);

/** Etapa mais adiantada que a conversa e o caderno já alcançaram. */
export function researchStep(messages: Msg[], notebookItems: number): Step {
  let step = 0;
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const p of m.parts as { type?: string; output?: unknown; input?: unknown }[]) {
      const name = typeof p?.type === "string" && p.type.startsWith("tool-") ? p.type.slice(5) : null;
      if (!name) continue;
      if (name === "analysis_plan") step = Math.max(step, 3);
      else if (name === "query_data" && (p.input as { cross?: unknown } | undefined)?.cross) step = Math.max(step, 2);
      else if (DATA_TOOLS.has(name)) step = Math.max(step, 1);
    }
  }
  if (notebookItems >= 2 && step >= 1) step = Math.max(step, 4);
  return STEPS[step];
}
