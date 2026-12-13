import "server-only";

import { tool } from "ai";
import { z } from "zod";

import type { Json } from "@duckdb/node-api";

import { cachedQuery } from "../db/cache.ts";
import { choosePresentation, inferRoles, type Form, type ResultColumn } from "../presentation.ts";

export type RunQueryOutput = {
  purpose: string;
  sql: string;
  columns: string[];
  rows: Record<string, Json>[];
  truncated: boolean;
  elapsedMs: number;
  cached: boolean;
  /** versão do banco que respondeu */
  dataVersion?: string;
  /** papéis das colunas e forma de apresentação, por regras (lib/presentation.ts) */
  roles: ResultColumn[];
  form: Form;
};

const MAX_ROWS = 500;

/**
 * Plano B: SQL escrito pelo modelo. Os limites vêm do banco (somente leitura, sem acesso
 * externo, uma instrução SELECT, tempo e linhas), não desta descrição.
 */
export const runQuery = tool({
  description:
    "Saída de emergência, quando nem as ferramentas prontas nem query_data expressam o cálculo: executa uma única consulta SELECT (DuckDB) " +
    "sobre as tabelas do catálogo e do núcleo (events, signals, normalizers). Consulte describe_catalog antes. " +
    "Células H3 em texto: lower(hex(h3_9)). Até 500 linhas.",
  inputSchema: z.object({
    purpose: z.string().describe("O que a consulta responde, em uma frase."),
    sql: z.string().describe("Uma única instrução SELECT."),
  }),
  execute: async ({ purpose, sql }): Promise<RunQueryOutput> => {
    const result = await cachedQuery(sql, { maxRows: MAX_ROWS });
    const roles = inferRoles(result.columns, result.rows);
    return { purpose, sql, ...result, roles, form: choosePresentation(roles, result.rows) };
  },
  toModelOutput: ({ output }) => ({
    type: "json",
    value: {
      columns: output.columns,
      rows: output.rows.slice(0, 50),
      rowCount: output.rows.length,
      truncated: output.truncated,
    },
  }),
});
