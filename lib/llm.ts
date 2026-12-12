import "server-only";

import { createOpenRouter } from "@openrouter/ai-sdk-provider";

/**
 * Modelos via OpenRouter, na ordem de OPENROUTER_LLM_MODEL_001..004. O primeiro é o principal
 * e os demais vão como fallback nativo da OpenRouter (parâmetro `models`), que troca de modelo
 * em erro, limite de uso ou indisponibilidade sem reabrir o streaming.
 */

const MODEL_VARS = [
  "OPENROUTER_LLM_MODEL_001",
  "OPENROUTER_LLM_MODEL_002",
  "OPENROUTER_LLM_MODEL_003",
  "OPENROUTER_LLM_MODEL_004",
] as const;

export function configuredModels(): string[] {
  return MODEL_VARS.map((v) => process.env[v]?.trim()).filter((m): m is string => Boolean(m));
}

/** Ordem de tentativa: o modelo escolhido na interface primeiro, depois os demais na ordem configurada. */
export function modelOrder(preferred?: string | null): string[] {
  const models = configuredModels();
  if (preferred && models.includes(preferred)) {
    return [preferred, ...models.filter((m) => m !== preferred)];
  }
  return models;
}

export function getModel(preferred?: string | null) {
  const apiKey = process.env.OPENROUTER_APIKEY;
  const order = modelOrder(preferred);
  if (!apiKey || order.length === 0) {
    throw new Error("OpenRouter não configurado (OPENROUTER_APIKEY e OPENROUTER_LLM_MODEL_001).");
  }
  const openrouter = createOpenRouter({ apiKey, headers: { "X-Title": "Toronto Data Insights" } });
  return {
    model: openrouter(order[0]),
    providerOptions: { openrouter: { models: order } },
    order,
  };
}
