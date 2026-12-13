import "server-only";

import type { DuckDBValue } from "@duckdb/node-api";

import { runReadOnlyQuery } from "./connection.ts";
import { resolveDbSource } from "./source.ts";

type QueryResult = Awaited<ReturnType<typeof runReadOnlyQuery>>;

/**
 * Cache de resultados por (versão dos dados, SQL normalizado, parâmetros, teto de linhas), na
 * memória da instância. A instância troca de banco quando a ingestão publica uma versão nova
 * (source.ts relê o ponteiro), então a versão entra na chave: um resultado da base antiga nunca
 * responde por uma consulta feita na nova. O prazo e o limite de entradas limitam a memória.
 */
const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 300;
const cache = new Map<string, { at: number; result: QueryResult }>();

export function cacheKey(sql: string, params: DuckDBValue[] = [], maxRows = 0, version = ""): string {
  return JSON.stringify([version, sql.replace(/\s+/g, " ").trim(), params, maxRows], (_, v) => (typeof v === "bigint" ? v.toString() : v));
}

export async function cachedQuery(
  sql: string,
  options: { params?: DuckDBValue[]; maxRows?: number } = {},
): Promise<QueryResult & { cached: boolean; dataVersion: string }> {
  const { version } = await resolveDbSource();
  const key = cacheKey(sql, options.params, options.maxRows, version);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) {
    // Reinsere para manter a ordem de uso (o mais antigo sai primeiro).
    cache.delete(key);
    cache.set(key, hit);
    return { ...hit.result, cached: true, dataVersion: version };
  }
  const result = await runReadOnlyQuery(sql, options);
  cache.set(key, { at: Date.now(), result });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  return { ...result, cached: false, dataVersion: version };
}
