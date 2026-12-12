import "server-only";

import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";

/**
 * Modelos via OpenRouter, na ordem de OPENROUTER_LLM_MODEL_001..004, em duas camadas:
 * - a OpenRouter troca de modelo sozinha dentro de um grupo (parâmetro `models`, no máximo 3);
 * - se o grupo inteiro falhar antes de começar a responder, o app tenta o grupo seguinte.
 */

/** Limite da OpenRouter para o parâmetro `models`. */
export const OPENROUTER_MAX_MODELS = 3;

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

export function modelGroups(order: string[], size = OPENROUTER_MAX_MODELS): string[][] {
  const groups: string[][] = [];
  for (let i = 0; i < order.length; i += size) groups.push(order.slice(i, i + size));
  return groups;
}

function withModels(options: LanguageModelV4CallOptions, models: string[]): LanguageModelV4CallOptions {
  const po = options.providerOptions ?? {};
  return { ...options, providerOptions: { ...po, openrouter: { ...(po.openrouter ?? {}), models } } };
}

/** Modelo que tenta cada grupo em ordem; um erro depois do início do streaming não é refeito. */
function fallbackModel(groups: { model: LanguageModelV4; models: string[] }[]): LanguageModelV4 {
  const first = groups[0].model;
  async function attempt<T>(options: LanguageModelV4CallOptions, call: (m: LanguageModelV4, o: LanguageModelV4CallOptions) => PromiseLike<T>) {
    let lastError: unknown;
    for (const g of groups) {
      if (options.abortSignal?.aborted) break;
      try {
        return await call(g.model, withModels(options, g.models));
      } catch (error) {
        lastError = error;
        console.warn(`OpenRouter: grupo [${g.models.join(", ")}] falhou; tentando o próximo.`, error instanceof Error ? error.message : error);
      }
    }
    throw lastError;
  }
  return {
    specificationVersion: "v4",
    provider: first.provider,
    modelId: first.modelId,
    supportedUrls: first.supportedUrls,
    doGenerate: (options) => attempt(options, (m, o) => m.doGenerate(o)),
    doStream: (options) => attempt(options, (m, o) => m.doStream(o)),
  };
}

export function getModel(preferred?: string | null) {
  const apiKey = process.env.OPENROUTER_APIKEY;
  const order = modelOrder(preferred);
  if (!apiKey || order.length === 0) {
    throw new Error("OpenRouter não configurado (OPENROUTER_APIKEY e OPENROUTER_LLM_MODEL_001).");
  }
  const openrouter = createOpenRouter({ apiKey, headers: { "X-Title": "Toronto Data Insights" } });
  const groups = modelGroups(order).map((models) => ({ model: openrouter(models[0]) as LanguageModelV4, models }));
  return { model: fallbackModel(groups), order };
}
