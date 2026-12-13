import type { Catalog, DatasetInfo } from "../catalog.ts";
import type { Lang } from "./index.ts";

/**
 * Catálogo com os textos no idioma pedido (títulos, descrições, ressalvas e dicionário de colunas),
 * a partir do bloco i18n dos manifestos. Cópia rasa: nomes, métricas e colunas continuam os da
 * fonte. Chamar depois de getCatalogFor, que completa as fichas das fontes Study.
 */
export function localizeCatalog(catalog: Catalog, lang: Lang): Catalog {
  if (lang === "pt") return catalog;
  const ds = (d: DatasetInfo): DatasetInfo => {
    const tx = d.i18n?.[lang];
    if (!tx) return d;
    const columns = Object.fromEntries(
      Object.entries(d.columns).map(([name, info]) => {
        const c = tx.columns?.[name];
        if (!c) return [name, info];
        return [name, { ...info, description: c.description ?? info.description, caveat: c.caveat ?? info.caveat, values: c.values ? { ...info.values, ...c.values } : info.values }];
      }),
    );
    return {
      ...d,
      title: tx.title ?? d.title,
      description: tx.description ?? d.description,
      notes: tx.coverage_notes ?? d.notes,
      refresh: tx.refresh ?? d.refresh,
      columns,
    };
  };
  const datasets = catalog.datasets.map(ds);
  const byName = new Map(datasets.map((d) => [d.name, d]));
  return {
    ...catalog,
    datasets,
    facts: catalog.facts.map((d) => byName.get(d.name) ?? ds(d)),
    concepts: catalog.concepts.map((c) => {
      const tx = c.i18n?.[lang];
      return tx ? { ...c, title: tx.title ?? c.title, description: tx.description ?? c.description, howToCross: tx.how_to_cross ?? c.howToCross } : c;
    }),
    outside: catalog.outside?.map((o) => {
      const d = byName.get(o.name);
      return d ? { ...o, title: d.title } : o;
    }),
  };
}
