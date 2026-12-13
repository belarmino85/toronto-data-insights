import "server-only";

import { tool } from "ai";
import { z } from "zod";

import type { Json } from "@duckdb/node-api";

import type { Catalog } from "../catalog.ts";
import { I18nError, type Lang } from "../i18n/index.ts";
import { cachedQuery } from "../db/cache.ts";
import { choosePresentation, type Form, type ResultColumn } from "../presentation.ts";
import { quoteIdent } from "../queries/builders.ts";
import {
  buildSpecQuery,
  crossHealthFromRow,
  CROSS_AXES,
  type CrossHealth,
  FILTER_OPS,
  MEASURE_OPS,
  NORMALIZERS,
  VIRTUAL_KEYS,
  type FilterSpec,
  type QuerySpec,
} from "../queries/spec.ts";
import { caveats, periodValue } from "./shared.ts";

export type QueryDataOutput = {
  purpose: string;
  dataset: string;
  datasetTitle: string;
  crossTitle?: string;
  spec: QuerySpec;
  sql: string;
  /** parâmetros do SQL, na ordem dos ? (para reproduzir fora da plataforma) */
  params?: (string | number)[];
  columns: ResultColumn[];
  rows: Record<string, Json>[];
  form: Form;
  treatments: string[];
  caveats: string[];
  from?: string;
  to?: string;
  truncated: boolean;
  cached: boolean;
  elapsedMs: number;
  /** versão do banco que respondeu */
  dataVersion?: string;
  /** taxas de casamento do cruzamento, por lado (só com cross) */
  crossHealth?: CrossHealth;
};

const filterSchema = z.object({
  column: z.string().describe("Coluna do dicionário ou eixo (ward, mes, ano, celula_h3)."),
  op: z.enum(FILTER_OPS).describe("eq/ne/in comparam sem diferenciar maiúsculas; contains busca trecho; gte/lte para números e datas."),
  value: z.union([z.string(), z.number()]).optional(),
  values: z.array(z.union([z.string(), z.number()])).max(50).optional().describe("Só com op = in."),
});

/** Valores mais frequentes de uma coluna, para corrigir um filtro que não casou. */
async function topValues(dataset: string, column: string): Promise<string[]> {
  if ((VIRTUAL_KEYS as readonly string[]).includes(column)) return [];
  const { rows } = await cachedQuery(
    `SELECT CAST(${quoteIdent(column)} AS VARCHAR) AS v FROM ${quoteIdent(dataset)} WHERE ${quoteIdent(column)} IS NOT NULL
     GROUP BY 1 ORDER BY count(*) DESC LIMIT 20`,
  );
  return rows.map((r) => String(r.v));
}

/** Esquema da consulta estruturada (ferramenta do modelo e rota de ajuste /api/query). */
export function querySpecSchema(catalog: Catalog) {
  const names = catalog.datasets.map((d) => d.name) as [string, ...string[]];
  return z.object({
    purpose: z.string().max(200).describe("O que a consulta responde, em uma frase."),
    dataset: z.enum(names),
    measures: z
      .array(
        z.object({
          op: z.enum(MEASURE_OPS).describe("count = registros únicos; share = % dos registros por grupo (exige group_by)."),
          column: z.string().optional().describe("Coluna numérica (sum, avg, median, p90, min, max) ou qualquer (count_distinct)."),
          duration: z
            .object({ from: z.string(), to: z.string(), unit: z.enum(["dias", "meses", "anos"]).optional() })
            .optional()
            .describe("Prazo entre duas colunas de data, no lugar de column. Ex.: application_date -> issued_date."),
          age_from_year: z.string().optional().describe("Idade em anos a partir de uma coluna de ano, no lugar de column."),
        }),
      )
      .min(1)
      .max(4),
    group_by: z.array(z.string()).max(2).optional().describe("Até 2: colunas do dicionário ou ward, mes, ano, celula_h3. Tempo primeiro."),
    filters: z.array(filterSchema).max(8).optional(),
    from: periodValue.optional().describe("Início do período (data do evento), inclusivo."),
    to: periodValue.optional().describe("Fim do período, inclusivo: para um ano inteiro use from e to iguais."),
    cross: z
      .object({
        dataset: z.enum(names),
        by: z.enum(CROSS_AXES).describe("endereco: mesmo ponto de endereço (geo_id); ward; celula_h3: mesma célula de ~0,1 km²."),
        mode: z.enum(["com", "sem"]).optional().describe("com (padrão): só registros com par na outra fonte; sem: só os sem par."),
        from: periodValue.optional(),
        to: periodValue.optional(),
        filters: z.array(filterSchema).max(6).optional(),
      })
      .optional()
      .describe("Restringe aos registros que têm (ou não têm) correspondente em outra fonte."),
    normalize: z
      .enum(NORMALIZERS)
      .optional()
      .describe("Com group_by ward ou celula_h3: divide a primeira medida por km², km de via ou ponto de endereço. Use ao comparar áreas."),
    limit: z.number().int().min(1).max(200).optional(),
  });
}

export type QueryDataInput = QuerySpec & { purpose: string };

/** Executa uma consulta estruturada: valida contra o catálogo, monta o SQL e consulta (com cache). */
export async function executeQuerySpec(catalog: Catalog, { purpose, ...spec }: QueryDataInput, lang: Lang = "pt"): Promise<QueryDataOutput> {
  const ds = catalog.datasets.find((d) => d.name === spec.dataset)!;
  const other = spec.cross ? catalog.datasets.find((d) => d.name === spec.cross!.dataset) : undefined;
  // SpecError traz a mensagem em português (para o modelo) e a chave para a rota traduzir.
  const built = buildSpecQuery(spec, ds, { other, concepts: catalog.concepts, lang });
  // A saúde do cruzamento roda junto; se falhar, o resultado sai sem ela (não derruba a resposta).
  const healthRun = built.health
    ? cachedQuery(built.health.sql, { params: built.params, maxRows: 1 }).catch((error) => {
        console.warn("cross_health", error instanceof Error ? error.message : error);
        return null;
      })
    : Promise.resolve(null);
  const [result, health] = await Promise.all([cachedQuery(built.sql, { params: built.params, maxRows: 200 }), healthRun]);
  if (result.rows.length === 0 || (result.rows.length === 1 && Number(result.rows[0].registros ?? 1) === 0)) {
    const eq = [...(spec.filters ?? []), ...(spec.cross?.filters ?? [])].find((f: FilterSpec) => f.op === "eq" || f.op === "in");
    if (eq) {
      const owner = (spec.filters ?? []).includes(eq) ? spec.dataset : spec.cross!.dataset;
      const values = await topValues(owner, eq.column);
      if (values.length) {
        throw new I18nError("Nenhum registro com {coluna} = \"{valor}\". Valores existentes: {lista}.", {
          coluna: eq.column,
          valor: String(eq.value ?? eq.values?.join(", ") ?? ""),
          lista: values.join("; "),
        });
      }
    }
  }
  const columnCaveats = built.usedColumns
    .map((c) => ds.columns[c]?.caveat && `${c}: ${ds.columns[c].caveat}`)
    .filter((c): c is string => Boolean(c));
  return {
    purpose,
    dataset: ds.name,
    datasetTitle: ds.title,
    crossTitle: other?.title,
    spec,
    sql: built.sql,
    params: built.params,
    columns: built.columns,
    rows: result.rows,
    form: choosePresentation(built.columns, result.rows),
    treatments: built.treatments,
    caveats: [...caveats(ds, lang), ...columnCaveats],
    from: spec.from,
    to: spec.to,
    truncated: result.truncated,
    cached: result.cached,
    elapsedMs: result.elapsedMs,
    dataVersion: result.dataVersion,
    ...(health?.rows[0] && other ? { crossHealth: crossHealthFromRow(health.rows[0], ds.title, other.title) } : {}),
  };

}

export function makeQueryData(catalog: Catalog, lang: Lang = "pt") {
  return tool({
    description:
      "Consulta estruturada sobre as colunas de um dataset: você descreve o cálculo e o servidor escreve o SQL, " +
      "com os tratamentos das armadilhas do dicionário (prazos negativos, anos implausíveis, registro único). " +
      "Use para médias, medianas, prazos entre duas datas, somas, proporções, contagens com filtros ou agrupamentos, " +
      "e para contar o que aparece em duas fontes (cross). Colunas: as do dicionário (describe_catalog com detail colunas). " +
      "Eixos comuns: ward, mes, ano, celula_h3. Devolve também a contagem de registros usados: não faça consulta de conferência.",
    inputSchema: querySpecSchema(catalog),
    execute: (input): Promise<QueryDataOutput> => executeQuerySpec(catalog, input as QueryDataInput, lang),
    toModelOutput: ({ output }) => ({
      type: "json",
      value: {
        columns: output.columns.map((c) => c.name),
        rows: output.rows.slice(0, 30),
        rowCount: output.rows.length,
        treatments: output.treatments,
        caveats: output.caveats.slice(0, 5),
        shownAs: output.form,
        ...(output.crossHealth ? { crossHealth: output.crossHealth } : {}),
      },
    }),
  });
}
