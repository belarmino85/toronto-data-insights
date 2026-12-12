import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";

import { getCatalog } from "@/lib/catalog";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { getModel } from "@/lib/llm";
import { systemPrompt } from "@/lib/prompt";
import { buildTools } from "@/lib/tools";

export const maxDuration = 60;

const MAX_BODY_BYTES = 200_000;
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
  const { model, providerOptions } = getModel(body.model);

  const result = streamText({
    model,
    providerOptions,
    instructions,
    messages: await convertToModelMessages(messages),
    tools,
    stopWhen: isStepCount(6),
    abortSignal: req.signal,
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream }),
  });
}
