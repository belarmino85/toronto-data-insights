import "server-only";

import { m, tr, type Lang } from "../i18n/index.ts";

import { tool } from "ai";
import { z } from "zod";

import { resolveFact, type Catalog } from "../catalog.ts";
import { cachedQuery } from "../db/cache.ts";
import { POINTS_MAX, pointsSql } from "../queries/builders.ts";
import { caveats, datasetEnum, num, periodValue, wardEnum, wardsSchema } from "./shared.ts";

export type ShowPointsOutput = {
  dataset: string;
  datasetTitle: string;
  colorBy?: string;
  filter?: { dimension: string; value: string };
  ward?: string;
  wards?: string[];
  from?: string;
  to?: string;
  points: { id: string; lat: number; lon: number; ward: string | null; category: string }[];
  /** categorias em ordem fixa pelo total (a cor segue a categoria); acima de 7, o resto vira "Outros" */
  categories: { name: string; count: number }[];
  /** valores da coluna do melhor ao pior estado (manifesto): colorem com a paleta de estado */
  scale?: string[];
  total: number;
  truncated: boolean;
  caveats: string[];
};

const MAX_CATEGORIES = 7;
export const OTHERS = m("Outros");

export function makeShowPoints(catalog: Catalog, lang: Lang = "pt") {
  return tool({
    description:
      "Mapa com um ponto por registro (ex.: cada ponte, cada alvará), colorido pelos valores de uma dimensão " +
      "(ex.: condição de conservação, tipo de obra, concessionária). Use quando a pergunta pede ver ou sinalizar cada item " +
      `no mapa, diferenciado por categoria. Até ${POINTS_MAX} pontos: para fontes grandes, filtre por período, ward ou valor.`,
    inputSchema: z.object({
      dataset: datasetEnum(catalog),
      color_by: z.string().optional().describe("Dimensão do dataset que colore os pontos."),
      filter: z.object({ dimension: z.string(), value: z.string() }).optional().describe("Mostra só um valor de dimensão."),
      ward: wardEnum(catalog).optional(),
      wards: wardsSchema(catalog),
      from: periodValue.optional(),
      to: periodValue.optional(),
    }),
    execute: async (input): Promise<ShowPointsOutput> => {
      const info = resolveFact(catalog, input.dataset, undefined, input.color_by);
      if (input.filter) resolveFact(catalog, input.dataset, undefined, input.filter.dimension);
      if (info.strategy === "none" || !info.idColumn) throw new Error(`${input.dataset} não tem localização.`);
      const q = pointsSql({
        dataset: info.name,
        idColumn: info.idColumn,
        colorColumn: input.color_by ? info.dimensions[input.color_by] : undefined,
        filter: input.filter ? { column: info.dimensions[input.filter.dimension], value: input.filter.value } : undefined,
        ward: input.ward,
        wards: input.wards,
        from: input.from,
        to: input.to,
      });
      const { rows } = await cachedQuery(q.sql, { params: q.params, maxRows: POINTS_MAX });
      const totals = new Map<string, number>();
      for (const r of rows) totals.set(String(r.category), num(r.category_total) ?? 0);
      const colorColumn = input.color_by ? info.dimensions[input.color_by] : undefined;
      const scale = colorColumn ? info.columns[colorColumn]?.scale : undefined;
      // Com escala, a legenda segue a escala (melhor ao pior) e depois o resto por total.
      const rank = (n: string) => (scale?.includes(n) ? scale.indexOf(n) : (scale?.length ?? 0));
      const ordered = [...totals.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0]));
      const kept = new Set(ordered.slice(0, ordered.length > MAX_CATEGORIES + 1 ? MAX_CATEGORIES : MAX_CATEGORIES + 1).map(([n]) => n));
      const others = ordered.filter(([n]) => !kept.has(n)).reduce((s, [, c]) => s + c, 0);
      const total = num(rows[0]?.total) ?? 0;
      return {
        dataset: info.name,
        datasetTitle: info.title,
        colorBy: input.color_by,
        filter: input.filter,
        ward: input.ward,
        wards: input.wards,
        from: input.from,
        to: input.to,
        points: rows.map((r) => ({
          id: String(r.id),
          lat: num(r.lat) ?? 0,
          lon: num(r.lon) ?? 0,
          ward: r.ward === null ? null : String(r.ward),
          category: kept.has(String(r.category)) ? String(r.category) : tr(lang, OTHERS),
        })),
        scale,
        categories: [...ordered.filter(([n]) => kept.has(n)).map(([name, count]) => ({ name, count })), ...(others ? [{ name: tr(lang, OTHERS), count: others }] : [])],
        total,
        truncated: total > rows.length,
        caveats: caveats(info, lang),
      };
    },
    // O modelo recebe só o resumo; os pontos vão para o componente.
    toModelOutput: ({ output }) => ({
      type: "json",
      value: { total: output.total, shown: output.points.length, truncated: output.truncated, categories: output.categories, caveats: output.caveats },
    }),
  });
}
