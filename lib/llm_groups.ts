/**
 * Perfis de modelo por tarefa (Roadmap P1-02). "principal": triagem, plano e consultas (a lista de
 * sempre, OPENROUTER_LLM_MODEL_001..004). "rapido": classificação de escopo e redação final, com
 * a lista OPENROUTER_LLM_MODEL_RAPIDO_001..004; sem essa lista, o perfil usa a principal. A lista
 * principal fica depois da do perfil como reserva, na ordem configurada.
 */
export type ModelRole = "principal" | "rapido";

export function roleOrder(role: ModelRole, principal: string[], roleList: string[]): string[] {
  if (role === "principal" || roleList.length === 0) return principal;
  return [...roleList, ...principal.filter((m) => !roleList.includes(m))];
}

/** A OpenRouter aceita no máximo 3 modelos no parâmetro `models`. */
export const OPENROUTER_MAX_MODELS = 3;

/**
 * Grupos de até `size` modelos, na ordem dada. Modelos pagos e gratuitos (sufixo :free) nunca
 * dividem um grupo: com a cota gratuita esgotada a OpenRouter responde 429 pelo grupo, o que
 * esconderia o erro real do modelo pago e o resultado dele.
 */
export function modelGroups(order: string[], size = OPENROUTER_MAX_MODELS): string[][] {
  const groups: string[][] = [];
  const free = (m: string) => m.endsWith(":free");
  for (const m of order) {
    const g = groups.at(-1);
    if (g && g.length < size && free(g[0]) === free(m)) g.push(m);
    else groups.push([m]);
  }
  return groups;
}
