import "server-only";

import { tool } from "ai";
import { z } from "zod";

import type { Catalog, DatasetInfo } from "../catalog.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import type { Lang } from "../i18n/index.ts";
import { buildAxisCountQuery, SELECTION_AXES, TableError, type SelectionAxis, type TableSpec } from "../queries/tabela.ts";
import { cruzarContagens, fold } from "../study/selecao.ts";
import { num, wardName } from "./shared.ts";

/** Seleção citada na pergunta, com o filtro já revalidado contra o catálogo. */
export type SelecaoPronta = {
  nome: string;
  spec: TableSpec;
  ds: DatasetInfo;
  /** registros quando foi salva */
  total: number;
  dataVersion: string | null;
  criterios: string;
};

export type CrossSelectionsOutput = {
  by: SelectionAxis;
  selections: {
    name: string;
    dataset: string;
    datasetTitle: string;
    criteria: string;
    /** registros hoje */
    total: number;
    /** registros quando foi salva */
    savedTotal: number;
    /** registros com o eixo preenchido */
    located: number;
    /** a base mudou desde que a seleção foi salva */
    changed: boolean;
  }[];
  /** chaves do eixo, primeiro as presentes em todas as seleções */
  rows: { key: string; label: string; counts: number[]; inAll: boolean }[];
  /** chaves com registros em todas as seleções e a soma de cada seleção nelas */
  common: { keys: number; counts: number[] };
  /** chaves com registros em ao menos uma seleção */
  keys: number;
  truncated: boolean;
  sql: string[];
};

const AXIS_LABEL: Record<SelectionAxis, string> = { ward: "ward", h3: "célula H3", month: "mês", centreline: "trecho de via" };

export function makeCrossSelections(catalog: Catalog, lang: Lang = "pt", selecoes: SelecaoPronta[] = [], dataVersion: string | null = null) {
  const lista = selecoes.map((s) => `"${s.nome}" (${s.ds.title})`).join(", ");
  return tool({
    description:
      "Conta os registros de seleções salvas pelo usuário na aba Dados (citadas na pergunta pelo nome) " +
      "por um eixo comum e marca as chaves presentes em todas: é assim que se cruzam conjuntos de fontes diferentes. " +
      "Use sempre que a pergunta citar uma seleção salva; nunca refaça o filtro com outra ferramenta. " +
      (lista ? `Seleções desta pergunta: ${lista}.` : "Nenhuma seleção foi citada nesta pergunta."),
    inputSchema: z.object({
      selections: z.array(z.string().min(1).max(60)).min(1).max(4).describe("Nomes das seleções, exatamente como citados."),
      by: z
        .enum(SELECTION_AXES)
        .describe("Eixo de correspondência: ward (região), h3 (célula de ~0,1 km²), month (mês) ou centreline (trecho de via; só fontes curadas)."),
      top: z.number().int().min(1).max(100).optional().describe("Quantas chaves listar (padrão 25)."),
    }),
    execute: async (input): Promise<CrossSelectionsOutput> => {
      const chosen = input.selections.map((n) => {
        const s = selecoes.find((x) => fold(x.nome) === fold(n));
        if (!s) {
          throw new Error(
            selecoes.length
              ? `Seleção desconhecida: "${n}". Citadas nesta pergunta: ${selecoes.map((x) => `"${x.nome}"`).join(", ")}.`
              : `Nenhuma seleção salva foi citada nesta pergunta: peça ao usuário para citar o nome com @.`,
          );
        }
        return s;
      });
      const unique = chosen.filter((s, i) => chosen.findIndex((x) => x.nome === s.nome) === i);
      const queries = unique.map((s) => {
        try {
          return buildAxisCountQuery(s.spec, s.ds, input.by);
        } catch (e) {
          if (e instanceof TableError) throw new Error(e.in(lang));
          throw e;
        }
      });
      const results = await Promise.all(queries.map((q) => runReadOnlyQuery(q.sql, { params: q.params, maxRows: 20_000 })));
      const maps = results.map((r) => new Map(r.rows.map((row) => [row.key === null ? null : String(row.key), num(row.n) ?? 0])));
      const x = cruzarContagens(maps, input.top ?? 25);
      return {
        by: input.by,
        selections: unique.map((s, i) => {
          const { total, located } = x.totals[i];
          return {
            name: s.nome,
            dataset: s.ds.name,
            datasetTitle: s.ds.title,
            criteria: s.criterios,
            total,
            savedTotal: s.total,
            located,
            changed: total !== s.total || Boolean(dataVersion && s.dataVersion && dataVersion !== s.dataVersion),
          };
        }),
        rows: x.rows.map((r) => ({ ...r, label: input.by === "ward" ? `${r.key} ${wardName(catalog, r.key) ?? ""}`.trim() : r.key })),
        common: x.common,
        keys: x.keys,
        truncated: x.truncated,
        sql: queries.map((q) => q.sql),
      };
    },
    toModelOutput: ({ output }) => ({
      type: "json",
      value: {
        eixo: AXIS_LABEL[output.by],
        selecoes: output.selections,
        chaves_com_registros: output.keys,
        chaves_em_todas: output.common.keys,
        soma_nas_chaves_comuns: output.common.counts,
        linhas: output.rows.map((r) => ({ chave: r.label, contagens: r.counts, em_todas: r.inAll })),
        aviso:
          "Correspondência por eixo comum, não por registro: diga qual eixo foi usado. " +
          (output.selections.some((s) => s.changed) ? "A base mudou desde que alguma seleção foi salva: cite o total de antes e o de agora." : ""),
      },
    }),
  });
}
