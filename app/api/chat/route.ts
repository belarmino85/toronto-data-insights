import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";

import { MAX_STEPS, routeNextStep } from "@/lib/analyst/routing";
import { getCatalog } from "@/lib/catalog";
import { answeredAndSuggested } from "@/lib/chat/stop";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { getModel } from "@/lib/llm";
import { systemPrompt } from "@/lib/prompt";
import { buildTools, TOOL_NAMES } from "@/lib/tools";

export const maxDuration = 60;

type ToolName = (typeof TOOL_NAMES)[number];

// O cliente já corta o histórico em ~1,5 MB (lib/chat/history.ts); o teto da Vercel é 4,5 MB.
const MAX_BODY_BYTES = 3_000_000;
const MAX_MESSAGES = 40;
const REQUESTS_PER_WINDOW = 30;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return jsonError(403, "Origem não permitida.");
  if (rateLimited(`chat:${clientIp(req)}`, REQUESTS_PER_WINDOW)) {
    return jsonError(429, "Muitas perguntas em pouco tempo. Tente de novo em alguns minutos.");
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, "Conversa longa demais: comece uma nova.");

  let body: { messages?: UIMessage[]; model?: string };
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, "Requisição inválida.");
  }
  const messages = Array.isArray(body.messages) ? body.messages.slice(-MAX_MESSAGES) : [];
  if (messages.length === 0) return jsonError(400, "Nenhuma mensagem.");

  const [catalog, instructions] = await Promise.all([getCatalog(), systemPrompt()]);
  const tools = buildTools(catalog);
  const { model } = getModel(body.model);

  const result = streamText({
    model,
    instructions,
    // Com as ferramentas, os resultados antigos chegam ao modelo na forma compacta (toModelOutput).
    messages: await convertToModelMessages(messages, { tools, ignoreIncompleteToolCalls: true }),
    tools,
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
          return { activeTools: TOOL_NAMES.filter((t) => t !== "analysis_plan" && t !== "triage_verdict") };
        default:
          return {};
      }
    },
    abortSignal: req.signal,
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream }),
  });
}
