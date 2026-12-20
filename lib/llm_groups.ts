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

/**
 * Modelo gratuito da OpenRouter: sufixo :free ou o roteador `openrouter/free`, que escolhe sozinho
 * um modelo gratuito com suporte às ferramentas pedidas.
 */
export function isFreeModelId(model: string): boolean {
  return model.endsWith(":free") || model === "openrouter/free";
}

/**
 * Janela de contexto (tokens) dos modelos abaixo do padrão da lista (~1M). O roteador gratuito pode
 * cair num modelo menor, e a OpenRouter anuncia 200K para ele.
 */
export const CONTEXT_LIMITS: Readonly<Record<string, number>> = { "openrouter/free": 200_000 };

/** Estimativa conservadora para texto e JSON em português: 3 caracteres por token. */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 3);
}

/** O pedido cabe na janela do modelo, com 10% de folga? Sem limite conhecido, cabe. */
export function fitsContext(model: string, tokens: number): boolean {
  const limit = CONTEXT_LIMITS[model];
  return limit === undefined || tokens <= limit * 0.9;
}

/** A OpenRouter aceita no máximo 3 modelos no parâmetro `models`. */
export const OPENROUTER_MAX_MODELS = 3;

/**
 * Grupos de até `size` modelos, na ordem dada. Modelos pagos e gratuitos (isFreeModelId) nunca
 * dividem um grupo: com a cota gratuita esgotada a OpenRouter responde 429 pelo grupo, o que
 * esconderia o erro real do modelo pago e o resultado dele.
 */
export function modelGroups(order: string[], size = OPENROUTER_MAX_MODELS): string[][] {
  const groups: string[][] = [];
  const free = isFreeModelId;
  for (const m of order) {
    const g = groups.at(-1);
    if (g && g.length < size && free(g[0]) === free(m)) g.push(m);
    else groups.push([m]);
  }
  return groups;
}
