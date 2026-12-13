import { connection, type NextRequest } from "next/server";

import { getCatalog } from "@/lib/catalog";
import { runAnalyticQuery } from "@/lib/db/connection";
import { resolveDbSource } from "@/lib/db/source";
import { clientIp, jsonError, rateLimited } from "@/lib/http/guard";
import { langFromHeaders, translator } from "@/lib/i18n";

/**
 * Células H3 de cada ward, sem LLM: o mapa por ward pinta as células do ward com o valor dele
 * (não há limites de ward publicados no lakehouse). Dado público e estável: cache longo.
 * GET /api/wards          células por ward
 * GET /api/wards?lista=1  códigos e nomes dos wards (seletor de região do estudo)
 */
let cached: Promise<Record<string, string[]>> | null = null;
let cachedVersion: string | null = null;

async function load(): Promise<Record<string, string[]>> {
  const { version } = await resolveDbSource();
  if (cachedVersion !== version) {
    cachedVersion = version;
    cached = null;
  }
  cached ??= runAnalyticQuery(
    `SELECT ward, lower(hex(h3_9)) AS cell FROM normalizers
     WHERE unit_type = 'h3_9' AND ward IS NOT NULL AND h3_9 IS NOT NULL ORDER BY ward`,
    { maxRows: 50_000 },
  ).then(({ rows }) => {
    const out: Record<string, string[]> = {};
    for (const r of rows) (out[String(r.ward)] ??= []).push(String(r.cell));
    return out;
  });
  cached.catch(() => {
    cached = null;
  });
  return cached;
}

export async function GET(req: NextRequest) {
  const t = translator(langFromHeaders(req.headers));
  await connection();
  if (rateLimited(`wards:${clientIp(req)}`, 60)) return jsonError(429, t("Muitas consultas."));
  try {
    if (req.nextUrl.searchParams.has("lista")) {
      const { wards } = await getCatalog();
      return Response.json({ ok: true, lista: wards }, { headers: { "cache-control": "public, max-age=86400" } });
    }
    return Response.json({ ok: true, wards: await load() }, { headers: { "cache-control": "public, max-age=86400" } });
  } catch (error) {
    return jsonError(500, error instanceof Error ? error.message : String(error));
  }
}
