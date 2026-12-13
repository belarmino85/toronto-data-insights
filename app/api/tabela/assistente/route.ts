import { generateText } from "ai";
import { connection } from "next/server";

import { getCatalogFor } from "@/lib/catalog";
import { overDailyQuota, paidAllowed } from "@/lib/chat/budget";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { langFromHeaders, translator } from "@/lib/i18n";
import { getModel } from "@/lib/llm";
import { MAX_PEDIDO, assistantPrompt, parseAssistantAnswer } from "@/lib/queries/filtro_assistente";

/**
 * Assistente do filtro avançado (aba Dados):
 * POST /api/tabela/assistente { dataset, pedido, model? } -> { ok, where?, sort?, ignored, note? }
 * O modelo vê só as colunas da fonte e devolve uma ficha de filtro; o servidor valida a ficha
 * (lib/queries/filtro_assistente.ts) e não consulta o banco. O usuário revisa antes de aplicar.
 */
export const maxDuration = 30;

const MAX_BODY_BYTES = 4_000;

export async function POST(req: Request) {
  const lang = langFromHeaders(req.headers);
  const t = translator(lang);
  await connection();
  if (!sameOrigin(req)) return jsonError(403, t("Origem não permitida."));
  const ip = clientIp(req);
  if (rateLimited(`filtro-assistente:${ip}`, 20)) return jsonError(429, t("Muitos pedidos em pouco tempo. Tente de novo em alguns minutos."));
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, t("Pedido longo demais."));
  let body: { dataset?: unknown; pedido?: unknown; model?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, t("Corpo inválido."));
  }
  const name = body.dataset;
  if (typeof name !== "string" || !/^[a-z0-9_]{1,80}$/.test(name)) return jsonError(400, t("Fonte inválida."));
  const pedido = typeof body.pedido === "string" ? body.pedido.replace(/\s+/g, " ").trim() : "";
  if (pedido.length < 3) return jsonError(400, t("Descreva o filtro em uma frase."));
  if (pedido.length > MAX_PEDIDO) return jsonError(400, t("Pedido longo demais: até {n} caracteres.", { n: MAX_PEDIDO }));
  if (overDailyQuota(ip)) return jsonError(429, t("Limite diário de perguntas atingido. Volte amanhã."));

  try {
    const catalog = await getCatalogFor([name], lang);
    const d = catalog.datasets.find((x) => x.name === name);
    if (!d) return jsonError(404, t("Fonte desconhecida."));
    const { model } = getModel(typeof body.model === "string" ? body.model : null, { allowPaid: await paidAllowed() });
    const today = new Date().toISOString().slice(0, 10);
    const { text, finishReason, usage } = await generateText({
      model,
      instructions: assistantPrompt(d, lang, today),
      prompt: `Pedido do usuário: """${pedido}"""\nJSON:`,
      // Modelos com raciocínio gastam a cota de saída antes de escrever o JSON (finishReason
      // "length", texto vazio): esforço baixo e folga de tokens. A tarefa é mapear palavras em colunas.
      maxOutputTokens: 4_000,
      providerOptions: { openrouter: { reasoning: { effort: "low" } } },
      abortSignal: AbortSignal.timeout(25_000),
    });
    const result = parseAssistantAnswer(text, d, lang);
    console.info(
      JSON.stringify({
        evt: "filtro_assistente",
        dataset: name,
        chars: pedido.length,
        conds: result.where ? JSON.stringify(result.where).split('"column"').length - 1 : 0,
        ignored: result.ignored.length,
        finish: finishReason,
        outputTokens: usage.outputTokens ?? null,
        ...(result.where || result.sort ? {} : { textChars: text.length }),
      }),
    );
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("filtro_assistente", error);
    const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return jsonError(502, timeout ? t("O assistente demorou demais. Tente de novo.") : t("O assistente não respondeu agora. Tente de novo."));
  }
}
