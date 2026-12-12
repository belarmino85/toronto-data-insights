import "server-only";

import { tool } from "ai";
import { z } from "zod";

import type { Catalog } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { caveats, dimensionValues } from "./shared.ts";

export type DescribeCatalogOutput = {
  datasets: {
    name: string;
    title: string;
    description: string;
    period: string | null;
    spatialCoverage: number | null;
    location: string;
    metrics: Record<string, string>;
    dimensions: Record<string, string[]>;
    /** atributos descritivos (não agregáveis em ranking pelas ferramentas rápidas) */
    attributes: string[];
    /** fração preenchida de cada dimensão e atributo */
    columnCoverage: Record<string, number>;
    caveats: string[];
    refresh: string | null;
  }[];
  coreTables: { table: string; comment: string | null; columns: { name: string; type: string; comment: string | null }[] }[];
};

const LOCATION: Record<string, string> = {
  point: "ponto próprio",
  line: "linha (células atravessadas)",
  geo_id_lookup: "endereço ou interseção",
  none: "sem localização",
};

const CORE_TABLES = ["events", "event_cells", "signals", "normalizers", "catalog_datasets"];

export function makeDescribeCatalog(catalog: Catalog) {
  return tool({
    description:
      "Descreve as fontes disponíveis: o que cada dataset contém, período coberto, como é localizado, " +
      "métricas, valores das dimensões e ressalvas de qualidade; e as colunas das tabelas do núcleo. " +
      "Use antes de responder sobre um dataset que ainda não apareceu na conversa e antes de run_query.",
    inputSchema: z.object({
      dataset: z
        .enum(catalog.facts.map((d) => d.name) as [string, ...string[]])
        .optional()
        .describe("Omitir para listar todos."),
    }),
    execute: async ({ dataset }): Promise<DescribeCatalogOutput> => {
      const chosen = catalog.facts.filter((d) => !dataset || d.name === dataset);
      const datasets = await Promise.all(
        chosen.map(async (d) => ({
          name: d.name,
          title: d.title,
          description: d.description,
          period: d.tMin && d.tMax ? `${d.tMin} a ${d.tMax}` : null,
          spatialCoverage: d.spatialCoverage,
          location: LOCATION[d.strategy] ?? d.strategy,
          metrics: d.metrics,
          dimensions: Object.fromEntries(
            await Promise.all(
              Object.keys(d.dimensions).map(async (dim) => [dim, await dimensionValues(d.name, dim, 15)] as const),
            ),
          ),
          attributes: Object.keys(d.attributes),
          columnCoverage: d.columnCoverage,
          caveats: caveats(d),
          refresh: d.refresh,
        })),
      );
      const { rows } = await runReadOnlyQuery(
        `SELECT t.table_name, t.comment AS table_comment, c.column_name, c.data_type, c.comment
         FROM duckdb_tables() t JOIN duckdb_columns() c USING (table_name)
         WHERE t.table_name IN (${CORE_TABLES.map(() => "?").join(", ")})
         ORDER BY t.table_name, c.column_index`,
        { params: CORE_TABLES },
      );
      const coreTables = CORE_TABLES.map((table) => {
        const cols = rows.filter((r) => r.table_name === table);
        return {
          table,
          comment: (cols[0]?.table_comment as string | null) ?? null,
          columns: cols.map((c) => ({
            name: String(c.column_name),
            type: String(c.data_type),
            comment: (c.comment as string | null) ?? null,
          })),
        };
      });
      return { datasets, coreTables };
    },
  });
}
