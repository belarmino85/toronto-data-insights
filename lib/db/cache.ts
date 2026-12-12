import "server-only";

import type { DuckDBValue } from "@duckdb/node-api";

import { runReadOnlyQuery } from "./connection.ts";

type QueryResult = Awaited<ReturnType<typeof runReadOnlyQuery>>;

/**
 * Cache de resultados por (SQL normalizado, parâmetros, teto de linhas), na memória da
 * instância. O banco é somente leitura e trocado só por um deploy novo (instâncias novas),
 * então a chave não precisa da versão dos dados; o prazo limita o uso de memória.
 */
const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 300;
const cache = new Map<string, { at: number; result: QueryResult }>();

export function cacheKey(sql: string, params: DuckDBValue[] = [], maxRows = 0): string {
  return JSON.stringify([sql.replace(/\s+/g, " ").trim(), params, maxRows], (_, v) => (typeof v === "bigint" ? v.toString() : v));
}

export async function cachedQuery(
  sql: string,
  options: { params?: DuckDBValue[]; maxRows?: number } = {},
): Promise<QueryResult & { cached: boolean }> {
  const key = cacheKey(sql, options.params, options.maxRows);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) {
    // Reinsere para manter a ordem de uso (o mais antigo sai primeiro).
    cache.delete(key);
    cache.set(key, hit);
    return { ...hit.result, cached: true };
  }
  const result = await runReadOnlyQuery(sql, options);
  cache.set(key, { at: Date.now(), result });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  return { ...result, cached: false };
}
