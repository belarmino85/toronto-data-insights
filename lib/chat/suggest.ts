/**
 * Sugestões de próximos passos geradas em código a partir da ficha da pesquisa e do catálogo
 * (estudo de jornada, seção 4.6), sem chamada ao modelo: recortes ainda não usados, evolução
 * no tempo, cruzamento com outra fonte pelos conceitos do catálogo e, depois de um
 * cruzamento, o estudo de associação.
 */

import type { Concept, DatasetInfo } from "../catalog.ts";
import type { QuerySpec } from "../queries/spec.ts";

export type Suggestion = { label: string; prompt: string };

type Ds = Pick<DatasetInfo, "name" | "title" | "role" | "dimensions" | "idColumn" | "strategy" | "granularity">;

const MAX = 4;

/**
 * Ficha equivalente à entrada de uma ferramenta de consulta, para as sugestões não repetirem
 * o recorte que acabou de ser mostrado (ex.: depois de uma série mensal, não sugerir "Evolução mensal").
 */
export function specFromTool(tool: string, input: Record<string, unknown>, datasets: Pick<Ds, "name" | "dimensions" | "granularity">[]): QuerySpec | undefined {
  const dataset = typeof input.dataset === "string" ? input.dataset : undefined;
  if (!dataset) return undefined;
  if (tool === "query_data") return input as unknown as QuerySpec;
  const ds = datasets.find((d) => d.name === dataset);
  const column = (dim: unknown) => (typeof dim === "string" ? (ds?.dimensions[dim] ?? dim) : undefined);
  const base = { dataset, measures: [{ op: "count" as const }], from: input.from as string | undefined, to: input.to as string | undefined };
  switch (tool) {
    case "rank_by": {
      const g = input.by === "ward" ? "ward" : input.by === "h3_9" ? "celula_h3" : column(input.dimension);
      return { ...base, group_by: g ? [g] : [] };
    }
    case "trend_over_time": {
      const time = ds?.granularity === "year" ? "ano" : "mes";
      const split = column(input.splitBy);
      return { ...base, group_by: split ? [time, split] : [time] };
    }
    case "show_on_map":
      return { ...base, group_by: ["celula_h3"] };
    case "show_points": {
      const color = column(input.color_by);
      return { ...base, group_by: color ? ["celula_h3", color] : ["celula_h3"] };
    }
    case "kpi_summary":
      return { ...base, group_by: [] };
    default:
      return undefined;
  }
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const short = (title: string) => title.replace(/\s*\(.*\)\s*$/, "");

export function suggestNext(
  input: { spec?: QuerySpec; datasets?: string[] },
  catalog: { datasets: Ds[]; concepts: Pick<Concept, "name" | "columns">[] },
): Suggestion[] {
  const name = input.spec?.dataset ?? input.datasets?.[0];
  const ds = catalog.datasets.find((d) => d.name === name);
  if (!ds) return [];
  const spec = input.spec;
  const groups = new Set(spec?.group_by ?? []);
  const refers = spec ? "a última consulta" : short(ds.title).toLowerCase();
  const out: Suggestion[] = [];
  const add = (label: string, prompt: string) => {
    if (out.length < MAX && !out.some((s) => s.label === label)) out.push({ label: clip(label, 60), prompt: clip(prompt, 300) });
  };
  const located = ds.idColumn !== null && ds.strategy !== "none";

  // Cruzamento feito: o passo seguinte é perguntar se a coincidência passa do acaso (estudo).
  const other = spec?.cross && catalog.datasets.find((d) => d.name === spec.cross!.dataset);
  if (other) {
    add(
      "Isso passa do acaso?",
      `A coincidência entre ${short(ds.title).toLowerCase()} e ${short(other.title).toLowerCase()} é maior do que o acaso explicaria?`,
    );
  }

  // Recorte por uma dimensão ainda não usada.
  const dim = Object.entries(ds.dimensions).find(([dimName, column]) => !groups.has(column) && !groups.has(dimName));
  if (dim) add(`Por ${dim[0].replace(/_/g, " ")}`, spec ? `Refaça ${refers} agrupando por ${dim[1]}.` : `Quantos registros de ${refers} por ${dim[1]}?`);

  // Território.
  if (located && !groups.has("ward")) add("Por ward", spec ? `Refaça ${refers} por ward.` : `Quais wards concentram mais ${refers}, por km²?`);

  // Tempo.
  if (ds.idColumn && !groups.has("mes") && !groups.has("ano")) {
    if (ds.granularity === "year") add("Por ano", spec ? `Refaça ${refers} por ano.` : `Como ${refers} evoluiu por ano?`);
    else add("Evolução mensal", spec ? `Mostre a evolução mensal de ${refers}.` : `Como ${refers} evoluiu mês a mês?`);
  }

  // Cruzamento com outra fonte: mesmo endereço quando as duas têm ponto de endereço, senão ward.
  if (!spec?.cross) {
    const address = catalog.concepts.find((c) => c.name === "ponto_de_endereco");
    const hasAddress = (d: string) => Boolean(address?.columns.some((c) => c.dataset === d));
    const partner = catalog.datasets.find((d) => d.role === "fact" && d.name !== ds.name && hasAddress(d.name) && hasAddress(ds.name));
    const byWard = catalog.datasets.find((d) => d.role === "fact" && d.name !== ds.name && d.idColumn && d.strategy !== "none");
    if (partner) {
      add(`Cruzar com ${short(partner.title).toLowerCase()}`, `Desses registros de ${short(ds.title).toLowerCase()}, quantos têm ${short(partner.title).toLowerCase()} no mesmo endereço?`);
    } else if (located && byWard) {
      add(`Comparar com ${short(byWard.title).toLowerCase()}`, `Compare ${short(ds.title).toLowerCase()} e ${short(byWard.title).toLowerCase()} por ward.`);
    }
  }
  return out;
}
