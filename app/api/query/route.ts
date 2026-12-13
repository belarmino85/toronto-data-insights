import { connection } from "next/server";

import { getCatalogFor, referencedDatasets } from "@/lib/catalog";
import { digest, signContext } from "@/lib/chat/context";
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
    const output = await executeQuerySpec(catalog, parsed.data as QueryDataInput, lang);
    // Resumo assinado do ajuste (P1-07): o navegador o guarda na conversa, e a próxima pergunta
    // parte do resultado ajustado, não do original.
    const secret = process.env.CONTEXT_SECRET?.trim() || null;
    const ctx = secret
      ? signContext(
          {
            v: 1,
            q: t("Ajuste por clique: {consulta}", { consulta: output.purpose }),
            a: "",
            verdict: "direto",
            results: [digest("query_data", parsed.data as Record<string, unknown>, { ...output, columns: output.columns.map((c) => c.name) })],
            t: Date.now(),
          },
          secret,
        )
      : null;
    return Response.json({ ok: true, output, ctx });
  } catch (error) {
    return jsonError(400, errorIn(error, lang));
  }
}
