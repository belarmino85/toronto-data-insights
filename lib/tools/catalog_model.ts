import type { DescribeCatalogOutput } from "./describe_catalog.ts";

/**
 * O que o modelo lê de `describe_catalog` (Roadmap P1-03). O componente mostra a saída completa;
 * o modelo recebe uma versão compacta, porque cada passo seguinte reenvia tudo o que já entrou no
 * contexto: dicionário em linhas, até 8 valores por dimensão, descrição curta e as tabelas do
 * núcleo só no modo "colunas" (o que antecede run_query).
 */

const MAX_VALUES = 8;
const MAX_DESCRIPTION = 240;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "?" : `${Math.round(v * 100)}%`);

function values(list: string[]): string {
  return list.length > MAX_VALUES ? `${list.slice(0, MAX_VALUES).join(", ")} (+${list.length - MAX_VALUES})` : list.join(", ");
}

export function catalogForModel(output: DescribeCatalogOutput) {
  const withColumns = output.datasets.some((d) => d.columns);
  return {
    datasets: output.datasets.map((d) => {
      const lowCoverage = Object.entries(d.columnCoverage)
        .filter(([, v]) => v < 0.5)
        .map(([k, v]) => `${k} ${pct(v)}`);
      return {
        name: d.name,
        title: d.title,
        role: d.role,
        description: clip(d.description, MAX_DESCRIPTION),
        period: d.period,
        location: d.location,
        metrics: Object.entries(d.metrics).map(([k, v]) => `${k}: ${v}`),
        dimensions: Object.entries(d.dimensions).map(([k, v]) => `${k}: ${values(v)}`),
        attributes: d.attributes,
        ...(lowCoverage.length ? { lowCoverage } : {}),
        // coluna | unidade | preenchimento | valores codificados | armadilha
        ...(d.columns
          ? {
              columns: d.columns.map((c) =>
                [
                  c.name,
                  clip(c.description, 120),
                  c.unit ?? "",
                  pct(c.filled),
                  c.values ? values(Object.entries(c.values).map(([k, v]) => `${k}=${v}`)) : "",
                  c.caveat ? clip(c.caveat, 160) : "",
                ]
                  .join(" | ")
                  .replace(/( \| )+$/, ""),
              ),
            }
          : {}),
        caveats: d.caveats.slice(0, 4),
      };
    }),
    ...(output.concepts.length
      ? {
          concepts: output.concepts.map((c) => ({
            name: c.name,
            howToCross: clip(c.howToCross, 300),
            columns: c.columns.map((col) => `${col.dataset}.${col.column} (${col.format})`),
          })),
        }
      : {}),
    ...(withColumns
      ? {
          coreTables: output.coreTables.map(
            (t) => `${t.table}${t.comment ? ` -- ${clip(t.comment, 160)}` : ""}: ${t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}`,
          ),
        }
      : { coreTables: "describe_catalog com detail = colunas traz as tabelas do núcleo para run_query" }),
  };
}
