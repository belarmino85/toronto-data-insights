/**
 * Seleções salvas da aba Dados: o retrato de um filtro (fonte, condições, região e período) com
 * nome, total de registros e versão do banco no momento de salvar. Mudar o filtro depois não muda
 * a seleção. O prompt cita a seleção pelo nome; só as citadas vão ao servidor, que revalida o
 * filtro contra o catálogo (lib/queries/tabela.ts) antes de qualquer consulta.
 */
import { m } from "../i18n/index.ts";
import type { Group, TableSpec } from "../queries/tabela.ts";

export const MAX_SELECOES = 20;
export const MAX_NOME = 60;
/** seleções que uma pergunta pode citar */
export const MAX_POR_PERGUNTA = 4;

export type SelecaoSpec = Pick<TableSpec, "dataset" | "where" | "ward" | "from" | "to">;

export type Selecao = {
  id: string;
  nome: string;
  dataset: string;
  /** título da fonte quando foi salva */
  fonte: string;
  spec: SelecaoSpec;
  /** registros no momento de salvar */
  total: number;
  /** critérios em texto, para a lista e para o modelo */
  criterios: string;
  dataVersion: string | null;
  /** data e hora de salvar, já formatadas */
  at: string;
};

/** O que vai ao servidor: nome, filtro e o total de quando foi salva. */
export type SelecaoEnviada = { nome: string; spec: SelecaoSpec; total: number; dataVersion: string | null };

export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Só o que define o conjunto de registros: colunas visíveis, ordenação e página ficam de fora. */
export function specDaSelecao(spec: TableSpec): SelecaoSpec {
  const out: SelecaoSpec = { dataset: spec.dataset };
  if (spec.where?.items.length) out.where = spec.where;
  if (spec.ward) out.ward = spec.ward;
  if (spec.from) out.from = spec.from;
  if (spec.to) out.to = spec.to;
  return out;
}

/** Mesmo conjunto de registros (para dizer se a grade mostra uma seleção salva ou um filtro novo). */
export function mesmoConjunto(a: SelecaoSpec, b: SelecaoSpec): boolean {
  return JSON.stringify(specDaSelecao(a as TableSpec)) === JSON.stringify(specDaSelecao(b as TableSpec));
}

/** Nome válido e livre: devolve o motivo da recusa, ou null. */
export function problemaNoNome(nome: string, lista: readonly Selecao[], ignorar?: string): string | null {
  const n = nome.trim();
  if (!n) return m("Dê um nome à seleção.");
  if (n.length > MAX_NOME) return m("Nome longo demais: até {n} caracteres.");
  if (/["@]/.test(n)) return m("O nome não pode ter aspas nem @.");
  if (lista.some((s) => s.id !== ignorar && fold(s.nome) === fold(n))) return m("Já existe uma seleção com esse nome.");
  return null;
}

const isObj = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x);
const isGroup = (x: unknown): x is Group => isObj(x) && (x.join === "and" || x.join === "or") && Array.isArray(x.items);

/** Lista guardada no navegador: descarta o que não tem a forma esperada. */
export function parseSelecoes(raw: unknown): Selecao[] {
  if (!Array.isArray(raw)) return [];
  const out: Selecao[] = [];
  for (const x of raw) {
    if (!isObj(x) || typeof x.id !== "string" || typeof x.nome !== "string" || typeof x.dataset !== "string" || !isObj(x.spec)) continue;
    const spec = x.spec as Record<string, unknown>;
    if (spec.dataset !== x.dataset || (spec.where !== undefined && !isGroup(spec.where))) continue;
    out.push({
      id: x.id,
      nome: x.nome.slice(0, MAX_NOME),
      dataset: x.dataset,
      fonte: typeof x.fonte === "string" ? x.fonte : x.dataset,
      spec: spec as SelecaoSpec,
      total: typeof x.total === "number" ? x.total : 0,
      criterios: typeof x.criterios === "string" ? x.criterios : "",
      dataVersion: typeof x.dataVersion === "string" ? x.dataVersion : null,
      at: typeof x.at === "string" ? x.at : "",
    });
    if (out.length >= MAX_SELECOES) break;
  }
  return out;
}

/**
 * Seleções citadas no texto: pelo nome entre aspas, depois de @ ou solto (sem diferenciar
 * maiúsculas e acentos). Nomes mais longos primeiro, para "Selecionados A2" não casar "Selecionados A".
 */
export function selecoesCitadas(text: string, lista: readonly Selecao[]): Selecao[] {
  let q = ` ${fold(text)} `;
  const hits: Selecao[] = [];
  for (const s of [...lista].sort((a, b) => b.nome.length - a.nome.length)) {
    const n = fold(s.nome);
    if (!n) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])@?${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "u");
    if (re.test(q)) {
      hits.push(s);
      q = q.replace(re, "$1 ");
    }
  }
  return hits.slice(0, MAX_POR_PERGUNTA);
}

/** Parte de `@...` sendo digitada no fim do texto antes do cursor (para o autocompletar). */
export function mencaoEmCurso(text: string, cursor: number): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && /[\p{L}\p{N}]/u.test(before[at - 1]))) return null;
  const query = before.slice(at + 1);
  if (query.length > MAX_NOME || /["\n]/.test(query)) return null;
  return { start: at, query };
}

/** Corpo do envio: valida a forma (o filtro é revalidado contra o catálogo no servidor). */
export function parseSelecoesEnviadas(raw: unknown): SelecaoEnviada[] {
  if (!Array.isArray(raw)) return [];
  const out: SelecaoEnviada[] = [];
  const seen = new Set<string>();
  for (const x of raw.slice(0, MAX_POR_PERGUNTA)) {
    if (!isObj(x) || typeof x.nome !== "string" || !isObj(x.spec) || typeof x.spec.dataset !== "string") continue;
    const nome = x.nome.trim().slice(0, MAX_NOME);
    if (!nome || seen.has(fold(nome)) || !/^[a-z0-9_]{1,80}$/.test(x.spec.dataset)) continue;
    seen.add(fold(nome));
    out.push({
      nome,
      spec: x.spec as SelecaoSpec,
      total: typeof x.total === "number" && Number.isFinite(x.total) ? x.total : 0,
      dataVersion: typeof x.dataVersion === "string" ? x.dataVersion.slice(0, 80) : null,
    });
  }
  return out;
}

/** Contagem de uma seleção por chave do eixo; a chave nula junta os registros sem o eixo. */
export type ContagemPorChave = Map<string | null, number>;

/**
 * Cruza as contagens de várias seleções pela chave do eixo: uma linha por chave com registros em
 * alguma seleção, primeiro as presentes em todas (interseção), ordenadas pelo menor valor entre
 * as seleções e depois pela soma. Também o total e os registros com o eixo de cada seleção.
 */
export function cruzarContagens(contagens: ContagemPorChave[], top: number) {
  const keys = new Set<string>();
  for (const m of contagens) for (const k of m.keys()) if (k !== null) keys.add(k);
  const soma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const rows = [...keys].map((key) => {
    const counts = contagens.map((m) => m.get(key) ?? 0);
    return { key, counts, inAll: counts.every((c) => c > 0) };
  });
  rows.sort((a, b) => Number(b.inAll) - Number(a.inAll) || Math.min(...b.counts) - Math.min(...a.counts) || soma(b.counts) - soma(a.counts) || a.key.localeCompare(b.key));
  const shared = rows.filter((r) => r.inAll);
  return {
    rows: rows.slice(0, top),
    keys: rows.length,
    truncated: rows.length > top,
    common: { keys: shared.length, counts: contagens.map((_, i) => soma(shared.map((r) => r.counts[i]))) },
    totals: contagens.map((m) => {
      const total = soma([...m.values()]);
      return { total, located: total - (m.get(null) ?? 0) };
    }),
  };
}

