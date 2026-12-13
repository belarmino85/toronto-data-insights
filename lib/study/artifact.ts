/**
 * Artefatos do estudo (mesa de estudo, M3): consultas estruturadas que o usuário manipula no painel.
 * Fonte, medida, agrupamento, normalização, forma e período mudam a ficha (QuerySpec) e o servidor
 * a executa por /api/query, sem passar pelo modelo. O artefato é a bancada (muda); o caderno é o
 * registro (não muda). Funções puras, usadas no navegador e nos testes.
 */

import type { Form, ResultColumn } from "../presentation.ts";
import type { MeasureSpec, QuerySpec } from "../queries/spec.ts";
import { applyRecorte, type Recorte } from "../chat/recorte.ts";
import { m as msg, tr, type Lang } from "../i18n/index.ts";

export const MAX_ARTIFACTS = 12;
export const FORMS = ["auto", "tabela", "barras", "linha", "mapa", "numero"] as const;
export type ArtifactForm = (typeof FORMS)[number];
export const FORM_LABEL: Record<ArtifactForm, string> = {
  auto: msg("Automática"),
  tabela: msg("Tabela"),
  barras: msg("Barras"),
  linha: msg("Linha"),
  mapa: msg("Mapa"),
  numero: msg("Número"),
};

export type Artifact = {
  id: string;
  title: string;
  /** ficha sem o recorte: período e região vêm do topo quando `followRecorte` */
  spec: QuerySpec;
  form: ArtifactForm;
  followRecorte: boolean;
  createdAt: string;
};

/** O que o painel sabe de uma fonte para montar as opções (GET /api/fontes?dataset=). */
export type ArtifactColumns = {
  dataset: string;
  located: boolean;
  timed: boolean;
  numeric: { name: string; label: string }[];
  categories: { name: string; label: string }[];
};

export const GROUPS = [
  { key: "", label: msg("Sem agrupamento") },
  { key: "ward", label: msg("Ward") },
  { key: "mes", label: msg("Mês") },
  { key: "ano", label: msg("Ano") },
  { key: "celula_h3", label: msg("Célula H3") },
] as const;

export const NORMALIZE_LABEL = { area_km2: msg("por km²"), road_km: msg("por km de via"), address_points: msg("por ponto de endereço") } as const;
export type Normalize = keyof typeof NORMALIZE_LABEL;

export type MeasureChoice = "count" | "share" | `${"sum" | "avg" | "median" | "max"}:${string}`;
export const MEASURE_OP_LABEL = { sum: msg("Soma de"), avg: msg("Média de"), median: msg("Mediana de"), max: msg("Máximo de") } as const;

export function measureChoice(m: MeasureSpec | undefined): MeasureChoice {
  if (!m || m.op === "count" || !m.column) return m?.op === "share" ? "share" : "count";
  if (m.op === "sum" || m.op === "avg" || m.op === "median" || m.op === "max") return `${m.op}:${m.column}`;
  return "count";
}

export function measureFromChoice(c: MeasureChoice): MeasureSpec {
  if (c === "count" || c === "share") return { op: c };
  const [op, ...rest] = c.split(":");
  return { op: op as MeasureSpec["op"], column: rest.join(":") };
}

/** Ficha inicial de um artefato criado a partir de uma fonte. */
export function defaultSpec(dataset: string, cols: Pick<ArtifactColumns, "located" | "timed">): QuerySpec {
  return {
    dataset,
    measures: [{ op: "count" }],
    group_by: cols.located ? ["ward"] : cols.timed ? ["ano"] : [],
    limit: 50,
  };
}

/**
 * Muda uma escolha e mantém a ficha válida: "% do grupo" exige agrupamento; normalização só com
 * ward ou célula; agrupar por tempo ou área exige que a fonte tenha data ou local.
 */
export function editSpec(spec: QuerySpec, change: { group?: string; measure?: MeasureChoice; normalize?: Normalize | "" }, cols?: ArtifactColumns): QuerySpec {
  const out: QuerySpec = { ...spec, measures: [...spec.measures] };
  if (change.group !== undefined) {
    out.group_by = change.group ? [change.group] : [];
  }
  if (change.measure !== undefined) out.measures = [measureFromChoice(change.measure), ...spec.measures.slice(1)];
  if (change.normalize !== undefined) out.normalize = change.normalize || undefined;

  const g = out.group_by?.[0] ?? "";
  if (cols) {
    if ((g === "ward" || g === "celula_h3") && !cols.located) out.group_by = [];
    if ((g === "mes" || g === "ano") && !cols.timed) out.group_by = [];
  }
  const area = out.group_by?.[0] === "ward" || out.group_by?.[0] === "celula_h3";
  if (!area) delete out.normalize;
  if (!out.group_by?.length && out.measures[0]?.op === "share") out.measures = [{ op: "count" }, ...out.measures.slice(1)];
  if (!out.group_by?.length) delete out.group_by;
  return out;
}

/** Ficha que vai ao servidor: a do artefato com o recorte do topo, quando o artefato o segue. */
export function specToRun(a: Artifact, recorte: Recorte | null, cols: Pick<ArtifactColumns, "located" | "timed"> | undefined): QuerySpec {
  if (!a.followRecorte || !recorte || !cols) return a.spec;
  return applyRecorte("query_data", a.spec as unknown as Record<string, unknown>, recorte, () => cols) as unknown as QuerySpec;
}

/** Formas que fazem sentido para as colunas do resultado. */
export function formsFor(columns: readonly Pick<ResultColumn, "role" | "normalized">[]): ArtifactForm[] {
  const keys = columns.filter((c) => c.role !== "medida");
  const out: ArtifactForm[] = ["auto", "tabela"];
  if (keys.length === 0) return [...out, "numero"];
  if (keys.length === 1 && keys[0].role !== "tempo") out.push("barras");
  if (keys[0].role === "tempo") out.push("linha");
  // Mapa de wards só com taxa (PRD 8.6); células H3 res. 9 têm área quase igual.
  const rate = columns.some((c) => c.role === "medida" && c.normalized);
  if (keys.length === 1 && (keys[0].role === "celula" || (keys[0].role === "ward" && rate))) out.push("mapa");
  return out;
}

/** Forma usada para desenhar: a escolhida, se couber; senão a das regras do servidor. */
export function effectiveForm(chosen: ArtifactForm, serverForm: Form, columns: readonly Pick<ResultColumn, "role" | "normalized">[]): Form {
  if (chosen === "auto" || !formsFor(columns).includes(chosen)) return serverForm;
  return chosen as Form;
}

/** Título automático, enquanto o usuário não der outro. */
export function autoTitle(sourceTitle: string, spec: QuerySpec, cols?: Pick<ArtifactColumns, "numeric" | "categories">, lang: Lang = "pt"): string {
  const m = spec.measures[0];
  const label = (name: string) => cols?.numeric.find((c) => c.name === name)?.label ?? name;
  const what =
    m?.op === "share" ? tr(lang, "% dos registros") : m?.column && m.op in MEASURE_OP_LABEL ? `${tr(lang, MEASURE_OP_LABEL[m.op as keyof typeof MEASURE_OP_LABEL])} ${label(m.column)}` : tr(lang, "Registros");
  const g = spec.group_by?.[0];
  const gl = GROUPS.find((x) => x.key === g)?.label;
  const by = g ? ` ${tr(lang, "por {grupo}", { grupo: gl ? tr(lang, gl).toLowerCase() : (cols?.categories.find((c) => c.name === g)?.label ?? g) })}` : "";
  const norm = spec.normalize ? ` ${tr(lang, NORMALIZE_LABEL[spec.normalize])}` : "";
  return `${what}${by}${norm} · ${sourceTitle}`.slice(0, 160);
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Lê artefatos guardados no navegador, descartando o que não tem o formato esperado. */
export function parseArtifacts(raw: unknown): Artifact[] {
  if (!Array.isArray(raw)) return [];
  const out: Artifact[] = [];
  for (const a of raw) {
    if (!isObj(a) || typeof a.id !== "string" || typeof a.title !== "string" || !isObj(a.spec)) continue;
    const spec = a.spec as Record<string, unknown>;
    if (typeof spec.dataset !== "string" || !Array.isArray(spec.measures) || spec.measures.length === 0) continue;
    out.push({
      id: a.id.slice(0, 60),
      title: a.title.slice(0, 160),
      spec: spec as unknown as QuerySpec,
      form: (FORMS as readonly string[]).includes(String(a.form)) ? (a.form as ArtifactForm) : "auto",
      followRecorte: a.followRecorte !== false,
      createdAt: typeof a.createdAt === "string" ? a.createdAt.slice(0, 40) : "",
    });
    if (out.length === MAX_ARTIFACTS) break;
  }
  return out;
}

/**
 * Ficha de um resultado do chat para virar artefato: sem o propósito e sem o recorte que as
 * ferramentas aplicaram (o artefato passa a seguir o recorte do topo).
 */
export function artifactFromResult(id: string, title: string, spec: QuerySpec & { purpose?: string }, recorte: Recorte | null, at: string): Artifact {
  const { purpose: _purpose, ...rest } = spec;
  void _purpose;
  const clean: QuerySpec = { ...rest };
  let follow = false;
  if (recorte && (recorte.ward || recorte.from || recorte.to)) {
    const wardFilter = (clean.filters ?? []).findIndex((f) => f.column === "ward" && f.op === "eq" && f.value === recorte.ward);
    const samePeriod = (clean.from ?? undefined) === recorte.from && (clean.to ?? undefined) === recorte.to;
    if (samePeriod && (!recorte.ward || wardFilter >= 0)) {
      follow = true;
      delete clean.from;
      delete clean.to;
      if (wardFilter >= 0) clean.filters = clean.filters!.filter((_, i) => i !== wardFilter);
      if (clean.filters && clean.filters.length === 0) delete clean.filters;
    }
  }
  return { id, title: title.slice(0, 160), spec: clean, form: "auto", followRecorte: follow, createdAt: at };
}

type TableCond = { column: string; op: string; value?: string | number; value2?: string | number; values?: (string | number)[] };
type TableGroup = { join: "and" | "or"; items: (TableCond | TableGroup)[] };

/**
 * Filtro da aba Dados como filtros de uma consulta estruturada, para "contar por esta coluna".
 * Só cabe o que a consulta estruturada expressa igual (condições combinadas por E, sem grupos OU
 * e sem "não contém", "começa com", "maior que" estrito...). Devolve null quando não cabe: o
 * artefato não pode contar sobre um filtro diferente do que o usuário vê.
 */
export function filtersFromTable(where: TableGroup | undefined): QuerySpec["filters"] | null {
  if (!where || where.items.length === 0) return [];
  const flat: TableCond[] = [];
  const walk = (g: TableGroup): boolean => {
    if (g.join === "or" && g.items.length > 1) return false;
    for (const it of g.items) {
      if ("items" in it) {
        if (!walk(it)) return false;
      } else flat.push(it);
    }
    return true;
  };
  if (!walk(where)) return null;
  const out: NonNullable<QuerySpec["filters"]> = [];
  for (const c of flat) {
    switch (c.op) {
      case "eq":
      case "ne":
      case "contains":
      case "gte":
      case "lte":
        out.push({ column: c.column, op: c.op, value: c.value });
        break;
      case "in":
        out.push({ column: c.column, op: "in", values: c.values });
        break;
      case "between": {
        const [lo, hi] = [c.value!, c.value2!].sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true })));
        out.push({ column: c.column, op: "gte", value: lo }, { column: c.column, op: "lte", value: hi });
        break;
      }
      case "not_empty":
        out.push({ column: c.column, op: "not_null" });
        break;
      default:
        return null;
    }
  }
  return out.length > 8 ? null : out;
}
