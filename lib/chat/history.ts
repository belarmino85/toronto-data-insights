/**
 * Histórico enviado a cada pergunta. O navegador guarda a conversa inteira, com os resultados
 * completos das ferramentas (um mapa tem até 6.000 células); para o modelo bastam as últimas
 * trocas. Mantém as mensagens mais recentes que cabem no limite, começando numa pergunta do
 * usuário, e sempre a última mensagem.
 */

export const HISTORY_LIMITS = { maxMessages: 20, maxBytes: 1_500_000 };

export function trimHistory<M extends { role: string }>(messages: M[], limits = HISTORY_LIMITS): M[] {
  const size = (m: M) => new TextEncoder().encode(JSON.stringify(m)).length;
  const kept: M[] = [];
  let bytes = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const b = size(messages[i]);
    if (kept.length > 0 && (kept.length >= limits.maxMessages || bytes + b > limits.maxBytes)) break;
    kept.unshift(messages[i]);
    bytes += b;
  }
  // Não começar no meio de uma troca: descarta respostas sem a pergunta que as originou.
  while (kept.length > 1 && kept[0].role !== "user") kept.shift();
  return kept;
}
