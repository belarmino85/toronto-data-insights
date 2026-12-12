import { connection, type NextRequest } from "next/server";

import { getCatalog } from "@/lib/catalog";
import { clientIp, jsonError, rateLimited } from "@/lib/http/guard";
import type { Ficha } from "@/lib/chat/fontes";

/**
 * Fontes que podem entrar no estudo, com os dados da ficha de cada uma, sem LLM.
 * GET /api/fontes
 */
export async function GET(req: NextRequest) {
  await connection();
  if (rateLimited(`fontes:${clientIp(req)}`, 60)) return jsonError(429, "Muitas consultas.");
  try {
    const catalog = await getCatalog();
    const fontes: Ficha[] = catalog.facts.map((d) => ({
      name: d.name,
      title: d.title,
      description: d.description,
      tMin: d.tMin,
      tMax: d.tMax,
      granularity: d.granularity,
      strategy: d.strategy,
      spatialCoverage: d.spatialCoverage,
      rowCount: d.rowCount,
      refresh: d.refresh,
      metrics: Object.keys(d.metrics),
      notes: d.notes,
      keywords: d.keywords,
      origin: d.origin ?? "curated",
    }));
    const eixos = catalog.datasets.filter((d) => d.role === "reference").map((d) => d.title);
    const concepts = catalog.concepts.map((c) => ({ name: c.name, title: c.title, columns: c.columns.map((col) => ({ dataset: col.dataset })) }));
    return Response.json({ ok: true, fontes, eixos, concepts }, { headers: { "cache-control": "public, max-age=3600" } });
  } catch (error) {
    return jsonError(500, error instanceof Error ? error.message : String(error));
  }
}
