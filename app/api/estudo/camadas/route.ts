import { connection, type NextRequest } from "next/server";

import { getCatalogFor } from "@/lib/catalog";
import { parseFontes } from "@/lib/chat/fontes";
import { parseRecorte } from "@/lib/chat/recorte";
import { runAnalyticQuery } from "@/lib/db/connection";
import { clientIp, jsonError, rateLimited } from "@/lib/http/guard";
import { rankBySql } from "@/lib/queries/builders";
import { errorIn, langFromHeaders, translator } from "@/lib/i18n";

/**
 * Camadas do mapa do estudo (mesa de estudo, M3), sem LLM: para cada fonte localizada do estudo,
 * a primeira métrica por ward no período do recorte, com a taxa pela normalização pedida.
 * GET /api/estudo/camadas?fontes=a,b&de=AAAA[-MM]&ate=AAAA[-MM]&normalizar=area_km2|road_km|address_points
 */
const NORMALIZE = ["area_km2", "road_km", "address_points"] as const;

export async function GET(req: NextRequest) {
  const lang = langFromHeaders(req.headers);
  const t = translator(lang);
  await connection();
  if (rateLimited(`camadas:${clientIp(req)}`, 60)) return jsonError(429, t("Muitas consultas."));
  const p = req.nextUrl.searchParams;
  try {
    const base = await getCatalogFor([], lang);
    const fontes = parseFontes(p.get("fontes") ?? "", base.facts.map((d) => d.name));
    if (!fontes) return Response.json({ ok: true, camadas: [] });
    const catalog = await getCatalogFor(fontes, lang);
    const recorte = parseRecorte({ from: p.get("de") ?? undefined, to: p.get("ate") ?? undefined }, []);
    const n = p.get("normalizar");
    const normalize = (NORMALIZE as readonly string[]).includes(n ?? "") ? (n as (typeof NORMALIZE)[number]) : "none";
    const camadas = await Promise.all(
      fontes.map(async (name) => {
        const d = catalog.facts.find((x) => x.name === name)!;
        const metric = Object.keys(d.metrics)[0];
        if (d.strategy === "none" || !metric) {
          return { dataset: name, title: d.title, located: false, metric: null, rows: [] as { ward: string; value: number; rate: number | null }[] };
        }
        const timed = d.tMin !== null;
        const q = rankBySql({
          dataset: name,
          metric,
          by: "ward",
          normalize,
          from: timed ? recorte?.from : undefined,
          to: timed ? recorte?.to : undefined,
          limit: 50,
        });
        const { rows } = await runAnalyticQuery(q.sql, { params: q.params, maxRows: 60 });
        return {
          dataset: name,
          title: d.title,
          located: true,
          metric,
          period: timed ? recorte : null,
          rows: rows.map((r) => ({ ward: String(r.key), value: Number(r.value), rate: r.rate === undefined || r.rate === null ? null : Number(r.rate) })),
        };
      }),
    );
    return Response.json({ ok: true, normalize, camadas });
  } catch (error) {
    return jsonError(400, errorIn(error, lang));
  }
}
