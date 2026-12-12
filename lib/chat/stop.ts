/** Ferramentas que não trazem dados: depois delas não há resultado a comentar. */
const NO_DATA = new Set(["suggest_next_steps", "triage_verdict", "describe_catalog"]);

type StepLike = { text: string; toolCalls: { toolName: string }[] };

/**
 * O turno termina nas sugestões, mas só se a resposta já foi escrita depois do último resultado
 * de dados. Se o modelo sugerir sem ter comentado o resultado, ele ganha mais um passo para escrever.
 */
export function answeredAndSuggested({ steps }: { steps: StepLike[] }): boolean {
  const last = steps.at(-1);
  if (!last?.toolCalls.some((c) => c.toolName === "suggest_next_steps")) return false;
  let lastData = -1;
  steps.forEach((s, i) => {
    if (s.toolCalls.some((c) => !NO_DATA.has(c.toolName))) lastData = i;
  });
  // O texto de um passo vem antes das chamadas dele: o resultado do passo i é comentado em i + 1.
  return steps.slice(lastData + 1).some((s) => s.text.trim().length > 0);
}
