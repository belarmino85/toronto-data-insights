import { connection } from "next/server";

import { getCatalogFor, referencedDatasets } from "@/lib/catalog";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { executeQuerySpec, querySpecSchema, type QueryDataInput } from "@/lib/tools/query_data";
import { errorIn, langFromHeaders, translator } from "@/lib/i18n";

/**
 * Ajuste de uma consulta estruturada por clique (período, agrupamento, filtro, normalização),
 * sem LLM: o componente edita a ficha e o servidor a executa com as mesmas validações e o
 * mesmo cache da ferramenta query_data.
 * POST /api/query { spec }
 */
const MAX_BODY_BYTES = 20_000;

export async function POST(req: Request) {
  const lang = langFromHeaders(req.headers);
  const t = translator(lang);
  await connection();
  if (!sameOrigin(req)) return jsonError(403, t("Origem não permitida."));
  if (rateLimited(`query:${clientIp(req)}`, 60)) return jsonError(429, t("Muitos ajustes em pouco tempo."));
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, t("Consulta grande demais."));
  try {
    const spec = (JSON.parse(raw) as { spec?: unknown }).spec;
    const catalog = await getCatalogFor(referencedDatasets({ spec }));
    const parsed = querySpecSchema(catalog).safeParse(spec);
    if (!parsed.success) return jsonError(400, t("Consulta inválida: {erro}.", { erro: parsed.error.issues[0]?.message ?? "formato" }));
    return Response.json({ ok: true, output: await executeQuerySpec(catalog, parsed.data as QueryDataInput, lang) });
  } catch (error) {
    return jsonError(400, errorIn(error, lang));
  }
}
