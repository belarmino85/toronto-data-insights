import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateText,
  isStepCount,
  streamText,
  toUIMessageStream,
} from "ai";

import { MAX_STEPS, routeNextStep } from "@/lib/analyst/routing";
import { getCatalog, getCatalogFor } from "@/lib/catalog";
import { paidAllowed, overDailyQuota } from "@/lib/chat/budget";
import { modelHistory, researchStage, sanitizeInput, signContext, TurnRecorder } from "@/lib/chat/context";
import {
  EXAMPLE_QUESTIONS,
  GREETING_REPLY,
  OUT_OF_SCOPE_REPLY,
  parseScopeAnswer,
  SCOPE_CLASSIFIER_PROMPT,
  scopeByRules,
} from "@/lib/chat/scope";
import { NarrationFilter } from "@/lib/chat/narration";
import { answeredAndSuggested } from "@/lib/chat/stop";
import { specFromTool, suggestNext } from "@/lib/chat/suggest";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { getModel } from "@/lib/llm";
import { systemPrompt } from "@/lib/prompt";
import { fontesInstruction, parseFontes, scopeCatalog } from "@/lib/chat/fontes";
import { parseRecorte, recorteInstruction } from "@/lib/chat/recorte";
import { buildTools, TOOL_NAMES } from "@/lib/tools";
import { withRecorte } from "@/lib/tools/recorte";

export const maxDuration = 60;

type ToolName = (typeof TOOL_NAMES)[number];

/** As sugestões saem do código ao fim do turno (lib/chat/suggest.ts): o modelo não as escreve. */
const MODEL_TOOLS = TOOL_NAMES.filter((t) => t !== "suggest_next_steps");
const ANSWER_TOOLS = MODEL_TOOLS.filter((t) => t !== "analysis_plan" && t !== "triage_verdict");

// O cliente manda só as perguntas e os resumos assinados (lib/chat/history.ts); 200 KB sobra.
const MAX_BODY_BYTES = 200_000;
const REQUESTS_PER_WINDOW = 30;
/** Tokens de saída por chamada ao modelo: resposta curta mais o raciocínio do modelo. */
const MAX_OUTPUT_TOKENS = 4_000;

/** Segredo do HMAC dos resumos de turno. Sem ele, cada pergunta começa sem contexto. */
function contextSecret(): string | null {
  return process.env.CONTEXT_SECRET?.trim() || null;
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return jsonError(403, "Origem não permitida.");
  const ip = clientIp(req);
  if (rateLimited(`chat:${ip}`, REQUESTS_PER_WINDOW)) {
    return jsonError(429, "Muitas perguntas em pouco tempo. Tente de novo em alguns minutos.");
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, "Conversa longa demais: comece uma nova.");

  let body: { messages?: unknown; model?: string; recorte?: unknown; fontes?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, "Requisição inválida.");
  }
  const secret = contextSecret();
  const input = sanitizeInput(body.messages, secret);
  if (!input.ok) return jsonError(input.status, input.error);
  if (overDailyQuota(ip)) return jsonError(429, "Limite diário de perguntas atingido. Volte amanhã.");

  const allowPaid = await paidAllowed();

  // Fase B: fora do tema ou cumprimento não chegam ao modelo principal.
  let scope = scopeByRules(input.question, input.history.length > 0);
  if (scope === "duvida") scope = await classifyScope(input.question, body.model, allowPaid);
  if (scope === "saudacao") return fixedReply(GREETING_REPLY);
  if (scope === "fora") {
    console.info(JSON.stringify({ evt: "chat_out_of_scope", chars: input.question.length }));
    return fixedReply(OUT_OF_SCOPE_REPLY);
  }

  const [fullCatalog, basePrompt] = await Promise.all([getCatalog(), systemPrompt(researchStage(input.history))]);
  // Fontes do estudo (até 5): o modelo e as ferramentas veem só elas e os eixos de referência
  // (lib/chat/fontes.ts). Sem seleção, as fontes curadas. Fontes da camada Study escolhidas são
  // carregadas aqui, antes de o modelo ver o catálogo (lib/db/study.ts).
  const fontes = parseFontes(body.fontes, fullCatalog.facts.map((d) => d.name));
  try {
    if (fontes) await getCatalogFor(fontes);
  } catch (error) {
    console.error("study_sources", error);
    return jsonError(503, `Não foi possível carregar as fontes do estudo agora: ${error instanceof Error ? error.message : "erro"}`);
  }
  const catalog = scopeCatalog(fullCatalog, fontes);
  const titleOf = (n: string) => fullCatalog.datasets.find((d) => d.name === n)?.title ?? n;
  // Recorte do estudo (região e período do topo da tela): validado contra o catálogo e aplicado
  // pelas ferramentas onde a entrada não trouxe ward ou período (lib/chat/recorte.ts).
  const recorte = parseRecorte(body.recorte, catalog.wards.map((w) => w.ward));
  const wardName = (w: string) => catalog.wards.find((x) => x.ward === w)?.name ?? null;
  const instructions = basePrompt + fontesInstruction(fontes, titleOf) + recorteInstruction(recorte, wardName);
  const tools = withRecorte(buildTools(catalog), recorte, catalog);
  const { model } = getModel(body.model, { allowPaid });
  const recorder = new TurnRecorder(input.question);
  const usage = { steps: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 };

  const result = streamText({
    model,
    instructions,
    // Só os resumos assinados dos turnos anteriores voltam ao modelo (lib/chat/context.ts).
    messages: modelHistory(input.history, input.question),
    tools,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // As sugestões fecham a resposta, desde que o resultado já tenha sido comentado.
    stopWhen: [isStepCount(MAX_STEPS), answeredAndSuggested],
    prepareStep: ({ steps }) => {
      const route = routeNextStep(steps);
      switch (route.kind) {
        case "force":
          return { activeTools: [route.toolName as ToolName], toolChoice: { type: "tool", toolName: route.toolName as ToolName } };
        case "triage_first":
          return { activeTools: route.tools as ToolName[], toolChoice: "required" };
        case "text_only":
          return { activeTools: [], toolChoice: "none" };
        case "no_plan":
          return { activeTools: ANSWER_TOOLS };
        case "no_more_queries":
          return { activeTools: ANSWER_TOOLS.filter((t) => t !== "run_query" && t !== "query_data") };
        default:
          return { activeTools: MODEL_TOOLS };
      }
    },
    abortSignal: req.signal,
  });

  // Observa o turno para montar o resumo assinado e o registro de custo, e acrescenta as
  // sugestões (geradas em código) antes do fim da mensagem.
  const narration = new NarrationFilter<{ type: string }>();
  const observed = result.stream.pipeThrough(
    new TransformStream({
      transform(part, controller) {
        if (part.type === "finish") {
          const summary = recorder.summary();
          const suggestions =
            summary.verdict === "direto" && summary.a
              ? suggestNext(
                  {
                    spec: recorder.lastQuery && specFromTool(recorder.lastQuery.tool, recorder.lastQuery.input, catalog.datasets),
                    datasets: summary.brief?.datasets,
                  },
                  catalog,
                )
              : [];
          if (suggestions.length) {
            const toolCallId = `sugestoes-${Date.now()}`;
            const input = { suggestions };
            controller.enqueue({ type: "tool-call", toolCallId, toolName: "suggest_next_steps", input } as never);
            controller.enqueue({ type: "tool-result", toolCallId, toolName: "suggest_next_steps", input, output: input } as never);
          }
        }
        recorder.observe(part as Parameters<TurnRecorder["observe"]>[0]);
        if (part.type === "finish-step") {
          usage.steps++;
          usage.inputTokens += part.usage.inputTokens ?? 0;
          usage.outputTokens += part.usage.outputTokens ?? 0;
          usage.cachedInputTokens += part.usage.inputTokenDetails?.cacheReadTokens ?? 0;
          const cost = (part.providerMetadata?.openrouter as { usage?: { cost?: number } } | undefined)?.usage?.cost;
          if (typeof cost === "number") usage.costUsd += cost;
        }
        for (const p of narration.push(part)) controller.enqueue(p as typeof part);
      },
    }),
  );

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: observed,
      messageMetadata: ({ part }) => {
        if (part.type !== "finish") return undefined;
        console.info(
          JSON.stringify({ evt: "chat_turn", stage: researchStage(input.history), queries: recorder.queries, paid: allowPaid, ...usage }),
        );
        return secret ? { ctx: signContext(recorder.summary(), secret) } : undefined;
      },
      onError: (error) => friendlyError(error),
    }),
  });
}

/** Classificação de escopo nos casos que as regras não resolvem: uma chamada curta, sem ferramentas. */
async function classifyScope(question: string, preferred: string | undefined, allowPaid: boolean): Promise<"dentro" | "fora"> {
  try {
    const { model } = getModel(preferred, { allowPaid });
    const { text } = await generateText({
      model,
      instructions: SCOPE_CLASSIFIER_PROMPT,
      prompt: `Mensagem: """${question}"""\nResposta (DENTRO ou FORA):`,
      maxOutputTokens: 400,
      abortSignal: AbortSignal.timeout(8_000),
    });
    return parseScopeAnswer(text);
  } catch {
    // Sem classificador, a pergunta segue: a triagem ainda recusa o que não tem dados.
    return "dentro";
  }
}

/** Resposta fixa, sem modelo: texto e sugestões clicáveis no formato do componente de sugestões. */
function fixedReply(text: string) {
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: ({ writer }) => {
        writer.write({ type: "start" });
        writer.write({ type: "text-start", id: "t" });
        writer.write({ type: "text-delta", id: "t", delta: text });
        writer.write({ type: "text-end", id: "t" });
        const toolCallId = "fixed-suggestions";
        const input = { suggestions: EXAMPLE_QUESTIONS };
        writer.write({ type: "tool-input-available", toolCallId, toolName: "suggest_next_steps", input });
        writer.write({ type: "tool-output-available", toolCallId, output: input });
        writer.write({ type: "finish" });
      },
    }),
  });
}

function friendlyError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (/429|rate limit|quota|limit exceeded/i.test(msg)) {
    return "O assistente atingiu o limite de uso por agora. Tente de novo mais tarde.";
  }
  console.error(error);
  return "Não foi possível responder agora. Tente de novo.";
}
