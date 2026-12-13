import { connection, type NextRequest } from "next/server";

import { getCatalog, getCatalogFor, localizeCatalog } from "@/lib/catalog";
import type { ArtifactColumns } from "@/lib/study/artifact";
import { clientIp, jsonError, rateLimited } from "@/lib/http/guard";
import type { Ficha } from "@/lib/chat/fontes";
import { isLang, langFromHeaders, translator, type Lang } from "@/lib/i18n";

/**
 * Fontes que podem entrar no estudo, com os dados da ficha de cada uma, sem LLM.
 * GET /api/fontes
 * GET /api/fontes?dataset=nome   colunas da fonte para os artefatos (medidas numéricas e categorias)
 */
const NUMERIC = /^(BIGINT|INTEGER|SMALLINT|TINYINT|UBIGINT|UINTEGER|USMALLINT|HUGEINT|DOUBLE|FLOAT|REAL|DECIMAL)/;

async function columnsOf(name: string, lang: Lang): Promise<ArtifactColumns | null> {
  const catalog = await getCatalogFor([name], lang);
  const d = catalog.facts.find((x) => x.name === name);
  if (!d) return null;
  const axis = new Set(d.axisColumns);
  const label = (c: string) => {
    const desc = d.columns[c]?.description;
    return desc ? `${c} (${desc.length > 50 ? `${desc.slice(0, 50)}...` : desc})` : c;
  };
  const numeric = Object.entries(d.columnTypes)
    .filter(([c, t]) => NUMERIC.test(t) && !axis.has(c) && !/(^|_)(id|objectid|lat|lon|latitude|longitude|x|y|h3_9|ward|year|ano)$/i.test(c) && !c.startsWith("_"))
    .slice(0, 30)
    .map(([c]) => ({ name: c, label: label(c) }));
  const categories = [...new Set(Object.values(d.dimensions))].filter((c) => c in d.columnTypes || c in d.columns).map((c) => ({ name: c, label: label(c) }));
  return { dataset: name, located: d.strategy !== "none", timed: d.tMin !== null, numeric, categories };
}

export async function GET(req: NextRequest) {
  // A resposta fica em cache público: o idioma vem na URL (?lang=), não só no cabeçalho.
  const q = req.nextUrl.searchParams.get("lang");
  const lang = isLang(q) ? q : langFromHeaders(req.headers);
  const t = translator(lang);
  await connection();
  if (rateLimited(`fontes:${clientIp(req)}`, 60)) return jsonError(429, t("Muitas consultas."));
  try {
    const dataset = req.nextUrl.searchParams.get("dataset");
    if (dataset !== null) {
      const cols = await columnsOf(dataset, lang);
      if (!cols) return jsonError(404, t("Fonte desconhecida."));
      return Response.json({ ok: true, colunas: cols }, { headers: { "cache-control": "public, max-age=3600" } });
    }
    const catalog = localizeCatalog(await getCatalog(), lang);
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
