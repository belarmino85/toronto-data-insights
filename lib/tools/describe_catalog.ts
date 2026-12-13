import "server-only";

import { m, tr, type Lang } from "../i18n/index.ts";

import { tool } from "ai";
import { z } from "zod";

import type { Catalog, ColumnInfo, Concept } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { catalogForModel } from "./catalog_model.ts";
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
    /** dicionário das colunas (só com detail = colunas), com o preenchimento medido */
    columns: (ColumnInfo & { name: string; filled: number | null })[] | null;
    caveats: string[];
    refresh: string | null;
    role: "fact" | "reference";
  }[];
  /** conceitos que ligam os datasets escolhidos a outros (só com detail = colunas) */
  concepts: Concept[];
  coreTables: { table: string; comment: string | null; columns: { name: string; type: string; comment: string | null }[] }[];
};

const LOCATION: Record<string, string> = {
  point: m("ponto próprio"),
  line: m("linha (células atravessadas)"),
  geo_id_lookup: m("endereço ou interseção"),
  none: m("sem localização"),
};

const CORE_TABLES = ["events", "event_cells", "signals", "normalizers", "catalog_datasets", "catalog_concepts"];

export function makeDescribeCatalog(catalog: Catalog, lang: Lang = "pt") {
  return tool({
    description:
      "Descreve as fontes disponíveis: o que cada dataset contém, período, como é localizado, métricas, " +
      "valores das dimensões e ressalvas. Com detail = colunas, traz também o dicionário de todas as colunas " +
      "(significado, unidade, valores codificados, armadilhas, preenchimento) e os conceitos que aparecem em mais " +
      "de um dataset, com o formato de cada coluna e como cruzar as fontes. Use antes da triagem para saber " +
      "exatamente quais dados existem e quais são necessários, e antes de run_query.",
    inputSchema: z.object({
      datasets: z
        .array(z.enum(catalog.datasets.map((d) => d.name) as [string, ...string[]]))
        .max(4)
        .optional()
        .describe("Datasets da pergunta (fatos ou referências). Omitir para listar todos os fatos, em resumo."),
      detail: z
        .enum(["resumo", "colunas"])
        .optional()
        .describe("resumo (padrão): métricas e dimensões. colunas: dicionário completo e conceitos para cruzamento."),
    }),
    execute: async ({ datasets: names, detail }): Promise<DescribeCatalogOutput> => {
      const full = detail === "colunas" && Boolean(names?.length);
      const chosen = names?.length ? catalog.datasets.filter((d) => names.includes(d.name)) : catalog.facts;
      const datasets = await Promise.all(
        chosen.map(async (d) => ({
          name: d.name,
          title: d.title,
          description: d.description,
          period: d.tMin && d.tMax ? tr(lang, "{de} a {ate}", { de: d.tMin, ate: d.tMax }) : null,
          spatialCoverage: d.spatialCoverage,
          location: LOCATION[d.strategy] ? tr(lang, LOCATION[d.strategy]) : d.strategy,
          metrics: d.metrics,
          dimensions: Object.fromEntries(
            await Promise.all(
              Object.keys(d.dimensions).map(async (dim) => [dim, await dimensionValues(d.name, dim, 15)] as const),
            ),
          ),
          attributes: Object.keys(d.attributes),
          columnCoverage: d.columnCoverage,
          columns: full
            ? Object.entries(d.columns).map(([name, info]) => ({ name, ...info, filled: d.columnCoverage[name] ?? null }))
            : null,
          caveats: caveats(d, lang),
          refresh: d.refresh,
          role: d.role,
        })),
      );
      const picked = new Set(chosen.map((d) => d.name));
      const concepts = full ? catalog.concepts.filter((c) => c.columns.some((col) => picked.has(col.dataset))) : [];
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
      return { datasets, concepts, coreTables };
    },
    toModelOutput: ({ output }) => ({ type: "json", value: catalogForModel(output) }),
  });
}
