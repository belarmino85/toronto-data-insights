import { z } from "zod";

import { PlanError } from "@/lib/analyst/plan";
import { addTest, previousPValues, signSession, studyKey, verifySession } from "@/lib/analyst/session";
import { runStudy, StudyError } from "@/lib/analyst/study";
import { getCatalogFor, referencedDatasets } from "@/lib/catalog";
import { QueryTimeoutError } from "@/lib/db/connection";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { planInputSchema } from "@/lib/tools/analysis_plan";
import { errorIn, langFromHeaders, translator } from "@/lib/i18n";

/**
 * Prévia em amostra e execução completa de um plano (PRD seções 8.4 e 8.9), sem passar pelo
 * modelo. O plano vem do cliente e é revalidado; a execução completa exige o custo aprovado
 * e confere que ele ainda vale.
 */

export const maxDuration = 60;

const REQUESTS_PER_WINDOW = 20;
const MAX_BODY_BYTES = 20_000;

export async function POST(req: Request) {
  const lang = langFromHeaders(req.headers);
  const t = translator(lang);
  if (!sameOrigin(req)) return jsonError(403, t("Origem não permitida."));
  if (rateLimited(`study:${clientIp(req)}`, REQUESTS_PER_WINDOW)) {
    return jsonError(429, t("Muitas execuções em pouco tempo. Tente de novo em alguns minutos."));
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, t("Plano grande demais."));

  const json: unknown = (() => {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  })();
  const catalog = await getCatalogFor(referencedDatasets(json)).catch(() => null);
  if (!catalog) return jsonError(503, t("Não foi possível carregar as fontes do estudo agora."));
  const names = catalog.facts.map((d) => d.name) as [string, ...string[]];
  const body = z
    .object({
      spec: planInputSchema(names),
      mode: z.enum(["preview", "full"]),
      approved: z.object({ rowsFull: z.number().nonnegative(), dbSecondsFull: z.number().nonnegative() }).optional(),
      session: z.string().max(4000).optional(),
    })
    .safeParse(json);
  if (!body.success) return jsonError(400, t("Plano inválido."));

  // Testes da sessão (lib/analyst/session.ts): sem segredo configurado, cada estudo conta sozinho.
  const secret = process.env.CONTEXT_SECRET?.trim() || null;
  const session = secret ? verifySession(body.data.session, secret) : null;
  const key = studyKey(body.data.spec);
  try {
    const { plan, result, pValue } = await runStudy(catalog, body.data.spec, body.data.mode, {
      approved: body.data.approved,
      signal: req.signal,
      lang,
      sessionPValues: previousPValues(session, key),
    });
    const next = secret && pValue !== null ? signSession(addTest(session, key, pValue), secret) : (body.data.session ?? null);
    return Response.json({ ok: true, cost: plan.cost, result, session: next });
  } catch (error) {
    if (error instanceof PlanError || error instanceof StudyError) return jsonError(422, errorIn(error, lang));
    if (error instanceof QueryTimeoutError) return jsonError(504, t("A consulta passou do tempo limite: reduza o período ou a área."));
    console.error("study", error);
    return jsonError(500, t("Falha ao executar o estudo."));
  }
}
