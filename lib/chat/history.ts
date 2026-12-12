/**
 * O que o navegador envia a cada pergunta. A conversa inteira, com os resultados completos das
 * ferramentas, fica só na tela: o servidor usa apenas a pergunta nova e os resumos assinados que
 * ele mesmo devolveu no metadado de cada resposta (lib/chat/context.ts). Por isso o envio leva só
 * o texto das perguntas e o metadado das respostas, das últimas trocas.
 */

export const HISTORY_LIMITS = { maxMessages: 10 };

type Sendable = { id?: string; role: string; parts?: unknown[]; metadata?: unknown };

const textParts = (parts: unknown[] | undefined) =>
  (parts ?? []).filter((p): p is { type: "text"; text: string } => (p as { type?: string })?.type === "text");

export function trimHistory<M extends Sendable>(messages: M[], limits = HISTORY_LIMITS): Sendable[] {
  const kept = messages.slice(-limits.maxMessages);
  // Não começar no meio de uma troca: descarta respostas sem a pergunta que as originou.
  while (kept.length > 1 && kept[0].role !== "user") kept.shift();
  return kept.map((m) =>
    m.role === "assistant"
      ? { id: m.id, role: m.role, parts: [], metadata: m.metadata }
      : { id: m.id, role: m.role, parts: textParts(m.parts), metadata: undefined },
  );
}
