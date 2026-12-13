import { parseFeedback, logEvent } from "@/lib/events";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { langFromHeaders, translator } from "@/lib/i18n";

/**
 * Retorno do usuário sobre uma resposta (P1-10): útil ou não, com um motivo de uma lista fechada.
 * Vira um evento no log; não guarda texto nem a pergunta.
 * POST /api/feedback { turn, useful, reason? }
 */
export async function POST(req: Request) {
  const t = translator(langFromHeaders(req.headers));
  if (!sameOrigin(req)) return jsonError(403, t("Origem não permitida."));
  if (rateLimited(`feedback:${clientIp(req)}`, 60)) return jsonError(429, t("Muitos ajustes em pouco tempo."));
  const raw = await req.text();
  if (raw.length > 500) return jsonError(413, t("Requisição inválida."));
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, t("Requisição inválida."));
  }
  const fb = parseFeedback(body);
  if (!fb) return jsonError(400, t("Requisição inválida."));
  logEvent({ evt: "feedback", ...fb });
  return Response.json({ ok: true });
}
