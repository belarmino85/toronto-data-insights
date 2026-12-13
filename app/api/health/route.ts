import { connection } from "next/server";

import { loadedStudySources, runReadOnlyQuery } from "@/lib/db/connection";
import { resolveDbSource } from "@/lib/db/source";

const processStartedAt = Date.now();
let firstRequestAt: number | null = null;

/**
 * Rota de saúde e de medição do ADR-001: confirma que o banco abre em modo travado
 * e informa o tempo da consulta e se esta é a primeira requisição da instância (cold start).
 */
export async function GET() {
  await connection(); // sempre por requisição: nunca prerenderizar a medição
  const coldStart = firstRequestAt === null;
  firstRequestAt ??= Date.now();
  const started = performance.now();
  try {
    const result = await runReadOnlyQuery(
      "SELECT name, role, row_count, loaded_at FROM catalog_datasets ORDER BY name",
    );
    const source = await resolveDbSource();
    return Response.json({
      ok: true,
      coldStart,
      dbSource: source.mode,
      dbPathname: source.pathname,
      dbVersion: source.version,
      dbPublishedAt: source.publishedAt,
      dbDownloadMs: source.downloadMs,
      dbBytes: source.bytes,
      studySources: loadedStudySources(),
      msSinceProcessStart: Date.now() - processStartedAt,
      totalMs: Math.round(performance.now() - started),
      queryMs: result.elapsedMs,
      datasets: result.rows,
    });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 503 },
    );
  }
}
