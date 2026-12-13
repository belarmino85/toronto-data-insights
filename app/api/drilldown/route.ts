import { connection, type NextRequest } from "next/server";

import { getCatalogFor, resolveFact } from "@/lib/catalog";
import { runReadOnlyQuery } from "@/lib/db/connection";
import { clientIp, jsonError, rateLimited } from "@/lib/http/guard";
import { drilldownSql } from "@/lib/queries/builders";
import { errorIn, langFromHeaders, translator } from "@/lib/i18n";

/**
 * Detalhe dos registros de uma célula ou ward, sem LLM: usado pelos componentes ao clicar
 * num mapa ou numa linha de ranking.
 * GET /api/drilldown?dataset=...&cell=...|ward=...&from=AAAA-MM&to=AAAA-MM
 */
export async function GET(req: NextRequest) {
  const lang = langFromHeaders(req.headers);
  const t = translator(lang);
  await connection();
  if (rateLimited(`drill:${clientIp(req)}`, 120)) return jsonError(429, t("Muitas consultas."));
  const p = req.nextUrl.searchParams;
  const dataset = p.get("dataset") ?? "";
  const cell = p.get("cell") ?? undefined;
  const ward = p.get("ward") ?? undefined;
  const from = p.get("from") ?? undefined;
  const to = p.get("to") ?? undefined;
  if (!cell && !ward) return jsonError(400, t("Informe cell ou ward."));
  try {
    const catalog = await getCatalogFor([dataset], lang);
    const info = resolveFact(catalog, dataset);
    if (!info.idColumn) return jsonError(400, t("Dataset sem identificador."));
    if (ward && !catalog.wards.some((w) => w.ward === ward)) return jsonError(400, t("Ward inválido."));
    const q = drilldownSql({
      dataset: info.name,
      idColumn: info.idColumn,
      dimensionColumns: info.dimensions,
      line: info.strategy === "line",
      cell,
      ward,
      from,
      to,
      limit: 100,
    });
    const result = await runReadOnlyQuery(q.sql, { params: q.params, maxRows: 100 });
    return Response.json({ ok: true, dataset: info.name, title: info.title, ...result });
  } catch (error) {
    return jsonError(400, errorIn(error, lang));
  }
}
