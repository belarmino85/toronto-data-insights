/**
 * Fontes do estudo: até 5 datasets escolhidos pelo usuário. Os datasets de referência (endereços,
 * eixos de via, interseções) são eixos fixos e não ocupam slot. O modelo e as ferramentas veem só
 * as fontes escolhidas; sem escolha, veem o catálogo todo. Funções puras, usadas no servidor e no
 * navegador.
 */

import type { Catalog, DatasetInfo } from "../catalog.ts";
import { m } from "../i18n/index.ts";

export const MAX_FONTES = 5;

/** Valida a seleção enviada pelo navegador: só fatos do catálogo, sem repetição, no máximo 5. */
export function parseFontes(raw: unknown, facts: readonly string[]): string[] | null {
  const list = typeof raw === "string" ? raw.split(",") : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const v of list) {
    if (typeof v !== "string") continue;
    const name = v.trim();
    if (facts.includes(name) && !out.includes(name)) out.push(name);
    if (out.length === MAX_FONTES) break;
  }
  return out.length ? out : null;
}

/**
 * Catálogo visto pelo estudo: as fontes escolhidas e os eixos de referência. Conceitos ficam só
 * com as colunas das fontes que restam e somem quando sobra menos de uma fonte para cruzar.
 */
export function scopeCatalog(catalog: Catalog, fontes: string[] | null): Catalog {
  // Sem escolha, o estudo usa as fontes curadas; as da camada Study entram só quando escolhidas.
  if (!fontes && !catalog.facts.some((d) => d.origin === "study")) return catalog;
  const keep = (d: DatasetInfo) => d.role === "reference" || (fontes ? fontes.includes(d.name) : d.origin !== "study");
  const datasets = catalog.datasets.filter(keep);
  const names = new Set(datasets.map((d) => d.name));
  const concepts = catalog.concepts
    .map((c) => ({ ...c, columns: c.columns.filter((col) => names.has(col.dataset)) }))
    .filter((c) => c.columns.length > 0);
  const outside = catalog.facts.filter((d) => !keep(d)).map(({ name, title, keywords }) => ({ name, title, keywords }));
  return { ...catalog, datasets, facts: catalog.facts.filter(keep), concepts, outside };
}

/** Nota acrescentada às instruções do modelo quando o estudo tem fontes escolhidas. */
export function fontesInstruction(fontes: string[] | null, titleOf: (name: string) => string): string {
  if (!fontes) return "";
  return (
    `\n\n## Fontes do estudo\n\nO usuário escolheu as fontes deste estudo: ${fontes.map(titleOf).join("; ")}. ` +
    "As ferramentas só aceitam essas fontes (e os eixos de referência: endereços, vias e interseções). " +
    "Se a pergunta precisa de dado de outra fonte, não substitua por uma parecida: diga qual fonte falta e que ela pode ser adicionada ao estudo no topo da tela."
  );
}

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `reason` em português (chave do dicionário); `hit` é o termo da pergunta que casou. */
export type FonteSugerida = { name: string; title: string; reason: string; hit: string };
type Matchable = Pick<DatasetInfo, "name" | "title" | "keywords">;

/** Onde cada termo da fonte casa na pergunta: posição do começo da palavra e o termo. */
function matchesIn(q: string, d: Matchable): { at: number; term: string }[] {
  const out: { at: number; term: string }[] = [];
  for (const k of d.keywords) {
    const re = new RegExp(`(^|[^a-z0-9])${escape(k)}`, "g");
    for (let m = re.exec(q); m; m = re.exec(q)) {
      out.push({ at: m.index + m[1].length, term: k });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return out;
}

/**
 * Fontes que a pergunta parece usar e que ainda não estão no estudo, com o termo que motivou
 * cada uma. Um termo casa com o começo de uma palavra da pergunta ("alvara" casa "alvarás").
 * A cobertura vale pela palavra da pergunta, não pelo termo: com Pontes no estudo ("ponte"),
 * outra fonte que casa a mesma palavra como "pontes" não é sugerida. O que o usuário dispensou
 * nesta conversa ("Seguir sem") não volta: nem as fontes (`dismissed.names`) nem outras fontes
 * pelo mesmo termo (`dismissed.terms`).
 */
export function suggestFontes(
  question: string,
  facts: readonly Matchable[],
  selected: readonly string[],
  max = 3,
  dismissed: { names: ReadonlySet<string>; terms: ReadonlySet<string> } = { names: new Set(), terms: new Set() },
): FonteSugerida[] {
  const q = strip(question);
  // Palavras que uma fonte do estudo já cobre não motivam sugestão ("bombeiros" com Incêndios já escolhida).
  const covered = new Set(facts.filter((d) => selected.includes(d.name)).flatMap((d) => matchesIn(q, d).map((x) => x.at)));
  const out: FonteSugerida[] = [];
  for (const d of facts) {
    if (selected.includes(d.name) || dismissed.names.has(d.name)) continue;
    const hit = matchesIn(q, d).find((x) => !covered.has(x.at) && !dismissed.terms.has(x.term))?.term;
    if (hit) out.push({ name: d.name, title: d.title, reason: `a pergunta fala em "${hit}"`, hit });
    if (out.length === max) break;
  }
  return out;
}

/**
 * Fonte fora do estudo a que um item citado como ausente se refere: pelo nome, pelo título ou por
 * um termo de sugestão. Serve para a triagem dizer "fora das fontes do estudo" em vez de
 * "não existe na plataforma".
 */
export function outsideSource(item: string, outside: readonly Matchable[]): Matchable | null {
  const t = strip(item.trim());
  if (!t) return null;
  for (const d of outside) {
    if (t === d.name || t.includes(strip(d.title)) || strip(d.title).includes(t)) return d;
    if (d.keywords.some((k) => new RegExp(`(^|[^a-z0-9])${escape(k)}`).test(t))) return d;
  }
  return null;
}

/** Como duas fontes se cruzam: eixos comuns que as duas têm. Vazio quando não cruzam. */
export function crossAxes(
  a: Pick<DatasetInfo, "name" | "strategy" | "tMin">,
  b: Pick<DatasetInfo, "name" | "strategy" | "tMin">,
  concepts: readonly { title: string; columns: readonly { dataset: string }[] }[] = [],
  t: (key: string) => string = (key) => key,
): string[] {
  const axes: string[] = [];
  if (a.strategy !== "none" && b.strategy !== "none") axes.push(t(m("ward e célula H3")));
  if (a.tMin !== null && b.tMin !== null) axes.push(t(m("mês")));
  for (const c of concepts) {
    const ds = new Set(c.columns.map((col) => col.dataset));
    if (ds.has(a.name) && ds.has(b.name)) axes.push(c.title.toLowerCase());
  }
  return axes;
}

/** O que o navegador recebe de cada fonte (GET /api/fontes) para slots, ficha e sugestões. */
export type Ficha = Pick<
  DatasetInfo,
  "name" | "title" | "description" | "tMin" | "tMax" | "granularity" | "strategy" | "spatialCoverage" | "rowCount" | "refresh" | "notes" | "keywords" | "origin"
> & { metrics: string[] };
export type FichaConcept = { name: string; title: string; columns: { dataset: string }[] };
