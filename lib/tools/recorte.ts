import "server-only";

import type { Catalog } from "../catalog.ts";
import { applyRecorte, type DatasetAxes, type Recorte } from "../chat/recorte.ts";

export function datasetAxes(catalog: Catalog): (dataset: string) => DatasetAxes | undefined {
  return (name) => {
    const d = catalog.datasets.find((x) => x.name === name);
    return d && { located: d.strategy !== "none", timed: d.tMin !== null };
  };
}

/** Envolve as ferramentas para preencherem o recorte do estudo onde a entrada não o trouxe. */
export function withRecorte<T extends Record<string, unknown>>(tools: T, recorte: Recorte | null, catalog: Catalog): T {
  if (!recorte) return tools;
  const axes = datasetAxes(catalog);
  const out: Record<string, unknown> = {};
  for (const [name, t] of Object.entries(tools)) {
    const def = t as { execute?: (input: unknown, opts: unknown) => unknown };
    out[name] = def.execute
      ? { ...def, execute: (input: unknown, opts: unknown) => def.execute!(applyRecorte(name, input as Record<string, unknown>, recorte, axes), opts) }
      : t;
  }
  return out as T;
}
