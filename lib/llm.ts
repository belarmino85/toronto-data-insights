import "server-only";

import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";

import { modelGroups, roleOrder, type ModelRole } from "./llm_groups.ts";
import { attemptOrder, enforcesTool, generateWithToolCheck, streamWithToolCheck, type Attempt } from "./llm_retry.ts";

export { modelGroups };
export type { ModelRole };

/**
 * Modelos na ordem OPENROUTER_LLM_MODEL_001..004 e depois NVIDIA_LLM_MODEL_001..002:
 * - a OpenRouter troca de modelo sozinha dentro de um grupo (parâmetro `models`, no máximo 3);
 *   pagos e gratuitos nunca dividem um grupo (lib/llm_groups.ts);
 * - se um grupo inteiro falhar antes de começar a responder, o app tenta o grupo seguinte.
 *   Ex.: o Muse gratuito sem cota (429) passa sozinho ao Muse pago;
 * - os modelos da NVIDIA (API compatível com OpenAI) são grupos de um modelo só, como última reserva.
 */

/** Limite da OpenRouter para o parâmetro `models`. */
export { OPENROUTER_MAX_MODELS } from "./llm_groups.ts";

const MODEL_VARS = [
  "OPENROUTER_LLM_MODEL_001",
  "OPENROUTER_LLM_MODEL_002",
  "OPENROUTER_LLM_MODEL_003",
  "OPENROUTER_LLM_MODEL_004",
] as const;

const NVIDIA_VARS = ["NVIDIA_LLM_MODEL_001", "NVIDIA_LLM_MODEL_002"] as const;

const RAPIDO_VARS = [
  "OPENROUTER_LLM_MODEL_RAPIDO_001",
  "OPENROUTER_LLM_MODEL_RAPIDO_002",
  "OPENROUTER_LLM_MODEL_RAPIDO_003",
  "OPENROUTER_LLM_MODEL_RAPIDO_004",
] as const;

const envList = (vars: readonly string[]) => vars.map((v) => process.env[v]?.trim()).filter((m): m is string => Boolean(m));

function nvidiaModels(): string[] {
  return process.env.NVIDIA_APIKEY?.trim() ? envList(NVIDIA_VARS) : [];
}

export function configuredModels(role: ModelRole = "principal"): string[] {
  const principal = [...(process.env.OPENROUTER_APIKEY?.trim() ? envList(MODEL_VARS) : []), ...nvidiaModels()];
  const rapido = process.env.OPENROUTER_APIKEY?.trim() ? envList(RAPIDO_VARS) : [];
  return roleOrder(role, principal, rapido);
}

/** Modelo cobrado por uso: OpenRouter sem o sufixo :free. A NVIDIA usa créditos de desenvolvedor, sem cobrança. */
export function isPaidModel(model: string): boolean {
  return !model.endsWith(":free") && !nvidiaModels().includes(model);
}

/**
 * Ordem de tentativa: o modelo escolhido na interface primeiro, depois os demais na ordem configurada.
 * Sem `allowPaid`, os modelos pagos saem da lista (orçamento diário esgotado).
 */
export function modelOrder(preferred?: string | null, allowPaid = true, role: ModelRole = "principal"): string[] {
  const models = configuredModels(role).filter((m) => allowPaid || !isPaidModel(m));
  // O modelo escolhido na interface vale para o raciocínio; o perfil rápido segue a própria ordem.
  if (role === "principal" && preferred && models.includes(preferred)) {
    return [preferred, ...models.filter((m) => m !== preferred)];
  }
  return models;
}


type Group = { model: LanguageModelV4; models: string[]; provider: "openrouter" | "nvidia" };

function withModels(options: LanguageModelV4CallOptions, g: Group): LanguageModelV4CallOptions {
  if (g.provider !== "openrouter") return options;
  const models = g.models;
  const po = options.providerOptions ?? {};
  return { ...options, providerOptions: { ...po, openrouter: { ...(po.openrouter ?? {}), models } } };
}

/**
 * Modelo que tenta cada grupo em ordem; um erro depois do início do streaming não é refeito, salvo
 * nos passos com ferramenta obrigatória, conferidos inteiros antes de seguir (llm_retry.ts).
 */
function fallbackModel(groups: Group[]): LanguageModelV4 {
  const first = groups[0].model;
  async function attempt<T>(options: LanguageModelV4CallOptions, call: (m: LanguageModelV4, o: LanguageModelV4CallOptions) => PromiseLike<T>) {
    let lastError: unknown;
    for (const g of groups) {
      if (options.abortSignal?.aborted) break;
      try {
        return await call(g.model, withModels(options, g));
      } catch (error) {
        lastError = error;
        console.warn(`${g.provider === "nvidia" ? "NVIDIA" : "OpenRouter"}: grupo [${g.models.join(", ")}] falhou; tentando o próximo.`, error instanceof Error ? error.message : error);
      }
    }
    throw lastError;
  }
  // Passo com ferramenta obrigatória: confere a resposta e tenta de novo sem a chamada (llm_retry.ts).
  function checked<T>(options: LanguageModelV4CallOptions, call: (m: LanguageModelV4, o: LanguageModelV4CallOptions) => PromiseLike<T>): Attempt<T>[] {
    return attemptOrder(groups).map((g) => ({ key: g.models.join(","), run: () => call(g.model, withModels(options, g)) }));
  }
  const log = (options: LanguageModelV4CallOptions) => (n: number, reason: string) =>
    console.warn(JSON.stringify({ evt: "tool_choice_retry", attempt: n, toolChoice: options.toolChoice, reason: reason.slice(0, 200) }));
  return {
    specificationVersion: "v4",
    provider: first.provider,
    modelId: first.modelId,
    supportedUrls: first.supportedUrls,
    doGenerate: (options) =>
      enforcesTool(options.toolChoice)
        ? generateWithToolCheck(checked(options, (m, o) => m.doGenerate(o)), options.toolChoice, { signal: options.abortSignal, log: log(options) })
        : attempt(options, (m, o) => m.doGenerate(o)),
    doStream: (options) =>
      enforcesTool(options.toolChoice)
        ? streamWithToolCheck(checked(options, (m, o) => m.doStream(o)), options.toolChoice, { signal: options.abortSignal, log: log(options) })
        : attempt(options, (m, o) => m.doStream(o)),
  };
}

export function getModel(preferred?: string | null, { allowPaid = true, role = "principal" }: { allowPaid?: boolean; role?: ModelRole } = {}) {
  const order = modelOrder(preferred, allowPaid, role);
  if (order.length === 0) {
    throw new Error("Nenhum LLM configurado (OPENROUTER_APIKEY e OPENROUTER_LLM_MODEL_001, ou NVIDIA_APIKEY e NVIDIA_LLM_MODEL_001).");
  }
  const nvidiaSet = new Set(nvidiaModels());
  const openrouter = process.env.OPENROUTER_APIKEY?.trim()
    ? createOpenRouter({ apiKey: process.env.OPENROUTER_APIKEY, headers: { "X-Title": "Toronto Data Insights" } })
    : null;
  const nvidia = nvidiaSet.size
    ? createOpenAICompatible({
        name: "nvidia",
        apiKey: process.env.NVIDIA_APIKEY,
        baseURL: process.env.NVIDIA_BASE_URL?.trim() || "https://integrate.api.nvidia.com/v1",
      })
    : null;
  // Trechos seguidos do mesmo provedor; a OpenRouter agrupa os seus, a NVIDIA vai um a um.
  const groups: Group[] = [];
  let run: string[] = [];
  const flush = () => {
    // usage.include: a OpenRouter devolve tokens e custo de cada chamada (registro de custo por turno).
    for (const models of modelGroups(run))
      groups.push({ model: openrouter!(models[0], { usage: { include: true } }) as LanguageModelV4, models, provider: "openrouter" });
    run = [];
  };
  for (const m of order) {
    if (nvidiaSet.has(m)) {
      flush();
      groups.push({ model: nvidia!(m) as LanguageModelV4, models: [m], provider: "nvidia" });
    } else run.push(m);
  }
  flush();
  return { model: fallbackModel(groups), order };
}
