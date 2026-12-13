import "server-only";

import { runReadOnlyQuery, loadStudySources } from "./db/connection.ts";
import { resolveDbSource } from "./db/source.ts";
import { getStudyManifest } from "./db/study.ts";
import { qualityNotes, studyDatasetInfo } from "./db/study_sql.ts";
import { localizeCatalog } from "./i18n/catalog.ts";
import { I18nError, translator, type Lang, type Vars } from "./i18n/index.ts";

export { localizeCatalog };

/**
 * Catálogo lido do banco (tabela catalog_datasets, gerada dos manifestos).
 * É a única fonte para os enums das ferramentas: um dataset novo aparece no chat sem
 * mudança de código.
 */

/**
 * event: ocorrência datada; interval: início e fim; forecast: datas planejadas ou previstas;
 * snapshot: retrato (só a data mais recente de cada registro, não forma série).
 */
export type TimeKind = "event" | "interval" | "forecast" | "snapshot";

export type DatasetInfo = {
  name: string;
  title: string;
  description: string;
  role: "fact" | "reference";
  /** curada (manifesto do app, banco do CI) ou automática (camada Study do lakehouse, sob demanda) */
  origin?: "curated" | "study";
  spatialCoverage: number | null;
  temporalCoverage: number | null;
  tMin: string | null;
  tMax: string | null;
  strategy: "point" | "line" | "geo_id_lookup" | "none";
  granularity: "day" | "month" | "year";
  /** semântica da data (manifesto, time.kind); ausente nas fontes automáticas */
  timeKind?: TimeKind;
  /** as datas incluem o futuro planejado */
  planned?: boolean;
  /** normalizador padrão ao comparar áreas (manifesto, normalize_by) */
  normalizeBy?: "area_km2" | "road_km" | "address_points";
  /** false quando os testes de conteúdo acharam datas suspeitas (fontes Study, P2-04) */
  temporalOk?: boolean;
  idColumn: string | null;
  metrics: Record<string, string>;
  /** dimensão -> coluna na tabela de origem */
  dimensions: Record<string, string>;
  /** atributos descritivos (não agregados em sinais) -> coluna */
  attributes: Record<string, string>;
  /** linhas na tabela do dataset e eventos no núcleo */
  rowCount: number;
  events: number | null;
  /** fração preenchida de cada dimensão e atributo, medida na ingestão (null se não medida) */
  columnCoverage: Record<string, number>;
  /** colunas da fonte que viram eixos comuns (id, datas, chave espacial) */
  axisColumns: string[];
  /** dicionário das colunas carregadas (manifesto, campo columns) */
  columns: Record<string, ColumnInfo>;
  /** tipo DuckDB de cada coluna da tabela (information_schema) */
  columnTypes: Record<string, string>;
  notes: string[];
  refresh: string | null;
  /** termos que indicam que uma pergunta usa a fonte (manifesto, campo keywords, nos três idiomas) */
  keywords: string[];
  /** textos traduzidos (manifesto, bloco i18n); o que faltar fica em português */
  i18n?: Partial<Record<Exclude<Lang, "pt">, DatasetText>>;
};

/** Textos de uma fonte num idioma (bloco i18n do manifesto). */
export type DatasetText = {
  title?: string;
  description?: string;
  coverage_notes?: string[];
  refresh?: string;
  columns?: Record<string, Partial<Pick<ColumnInfo, "description" | "values" | "caveat">>>;
  keywords?: string[];
};

export type ColumnInfo = {
  description: string;
  unit?: string;
  values?: Record<string, string>;
  caveat?: string;
  /** valores do melhor ao pior estado: colorem com a paleta de estado (verde a vermelho) */
  scale?: string[];
};

/** Conceito que aparece em mais de um dataset (catalog/concepts.yml, tabela catalog_concepts). */
export type Concept = {
  name: string;
  title: string;
  description: string;
  howToCross: string;
  columns: { dataset: string; column: string; format: string }[];
  i18n?: Partial<Record<Exclude<Lang, "pt">, { title?: string; description?: string; how_to_cross?: string }>>;
};

export type Catalog = {
  datasets: DatasetInfo[];
  facts: DatasetInfo[];
  concepts: Concept[];
  wards: { ward: string; name: string }[];
  /** fatos que existem na plataforma mas ficaram fora das fontes do estudo (scopeCatalog) */
  outside?: Pick<DatasetInfo, "name" | "title" | "keywords">[];
};

type Manifest = {
  id?: string;
  space?: { strategy?: DatasetInfo["strategy"]; key?: string; geometry_column?: string };
  time?: {
    granularity?: DatasetInfo["granularity"];
    start?: string;
    end?: string;
    kind?: TimeKind;
    planned?: boolean;
    publication_lag_days?: number;
  };
  normalize_by?: "area_km2" | "road_km" | "address_points";
  metrics?: Record<string, string>;
  dimensions?: Record<string, string | { from: string; map: string }>;
  attributes?: Record<string, string>;
  columns?: Record<string, ColumnInfo>;
  coverage_notes?: string[];
  refresh?: string;
  keywords?: string[];
  i18n?: DatasetInfo["i18n"];
};

let catalogPromise: Promise<Catalog> | null = null;
/** Versão do banco de onde veio o catálogo em memória: banco novo, catálogo novo (cobertura, linhas). */
let catalogVersion: string | null = null;

async function loadCatalog(): Promise<Catalog> {
  const { rows } = await runReadOnlyQuery(
    `SELECT name, title_pt, description_pt, role, spatial_coverage, temporal_coverage,
            CAST(t_min AS VARCHAR) AS t_min, CAST(t_max AS VARCHAR) AS t_max, CAST(manifest AS VARCHAR) AS manifest,
            CAST(row_count AS DOUBLE) AS row_count, CAST(coverage AS VARCHAR) AS coverage
     FROM catalog_datasets ORDER BY name`,
  );
  const types = await runReadOnlyQuery(
    "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'main'",
  ).catch(() => ({ rows: [] as Record<string, unknown>[] }));
  const typesOf = (table: string) =>
    Object.fromEntries(types.rows.filter((t) => t.table_name === table).map((t) => [String(t.column_name), String(t.data_type)]));
  const datasets = rows.map((r): DatasetInfo => {
    const m = JSON.parse(String(r.manifest)) as Manifest;
    const cov = r.coverage ? (JSON.parse(String(r.coverage)) as { events?: number; columns?: Record<string, number> }) : {};
    const dimensions = Object.fromEntries(
      Object.entries(m.dimensions ?? {}).map(([name, spec]) => [
        name,
        typeof spec === "string" ? spec : name,
      ]),
    );
    return {
      name: String(r.name),
      title: String(r.title_pt),
      description: String(r.description_pt),
      role: r.role === "fact" ? "fact" : "reference",
      origin: "curated",
      spatialCoverage: r.spatial_coverage === null ? null : Number(r.spatial_coverage),
      temporalCoverage: r.temporal_coverage === null ? null : Number(r.temporal_coverage),
      tMin: (r.t_min as string | null) ?? null,
      tMax: (r.t_max as string | null) ?? null,
      strategy: m.space?.strategy ?? "none",
      granularity: m.time?.granularity ?? "day",
      ...(m.time?.kind ? { timeKind: m.time.kind } : {}),
      ...(m.time?.planned ? { planned: true } : {}),
      ...(m.normalize_by ? { normalizeBy: m.normalize_by } : {}),
      idColumn: m.id ?? null,
      metrics: m.metrics ?? {},
      dimensions,
      attributes: m.attributes ?? {},
      rowCount: Number(r.row_count ?? 0),
      events: cov.events ?? null,
      columnCoverage: cov.columns ?? {},
      axisColumns: [m.id, m.time?.start, m.time?.end, m.space?.key, m.space?.geometry_column].filter((c): c is string => Boolean(c)),
      columns: m.columns ?? {},
      columnTypes: typesOf(String(r.name)),
      notes: m.coverage_notes ?? [],
      refresh: m.refresh ?? null,
      // Termos dos três idiomas: a busca e as sugestões de fonte valem em qualquer página.
      keywords: [...new Set([...(m.keywords ?? []), ...(m.i18n?.en?.keywords ?? []), ...(m.i18n?.fr?.keywords ?? [])])],
      i18n: m.i18n,
    };
  });
  const wards = await runReadOnlyQuery(
    "SELECT ward, min(ward_name) AS name FROM address_points WHERE ward IS NOT NULL GROUP BY ward ORDER BY ward",
  );
  // Bancos anteriores aos conceitos não têm a tabela, e os anteriores às traduções não têm i18n:
  // o catálogo segue sem eles.
  const concepts = await runReadOnlyQuery(
    "SELECT name, title, description, how_to_cross, CAST(columns AS VARCHAR) AS columns, CAST(i18n AS VARCHAR) AS i18n FROM catalog_concepts ORDER BY name",
  )
    .catch(() =>
      runReadOnlyQuery("SELECT name, title, description, how_to_cross, CAST(columns AS VARCHAR) AS columns FROM catalog_concepts ORDER BY name"),
    )
    .catch(() => ({ rows: [] as Record<string, unknown>[] }));
  // Fontes automáticas da camada Study: só as que o banco curado não tem. Sem o manifesto
  // (lakehouse fora do ar), o catálogo segue só com as curadas.
  const known = new Set(datasets.map((d) => d.name));
  const study = (await getStudyManifest().catch(() => [])).filter((e) => !known.has(e.name)).map(studyDatasetInfo);
  datasets.push(...study);
  return {
    datasets,
    facts: datasets.filter((d) => d.role === "fact" && Object.keys(d.metrics).length > 0),
    concepts: concepts.rows.map((c) => ({
      name: String(c.name),
      title: String(c.title),
      description: String(c.description),
      howToCross: String(c.how_to_cross),
      columns: JSON.parse(String(c.columns)) as Concept["columns"],
      i18n: c.i18n ? (JSON.parse(String(c.i18n)) as Concept["i18n"]) : undefined,
    })),
    wards: wards.rows.map((w) => ({ ward: String(w.ward), name: String(w.name) })),
  };
}

export async function getCatalog(): Promise<Catalog> {
  const { version } = await resolveDbSource();
  if (catalogVersion !== version) {
    catalogVersion = version;
    catalogPromise = null;
  }
  if (!catalogPromise) {
    const p = loadCatalog();
    catalogPromise = p;
    p.catch(() => {
      if (catalogPromise === p) catalogPromise = null;
    });
  }
  return catalogPromise;
}

/**
 * Catálogo pronto para consultar as fontes pedidas: carrega as fontes Study entre elas (arquivos
 * no disco, views no banco do estudo) e completa as fichas com tipos de coluna e dimensões.
 * Com `lang`, os textos vêm no idioma pedido (localizeCatalog).
 */
export async function getCatalogFor(names: readonly string[], lang: Lang = "pt"): Promise<Catalog> {
  return localizeCatalog(await loadFor(names), lang);
}

async function loadFor(names: readonly string[]): Promise<Catalog> {
  const catalog = await getCatalog();
  const study = catalog.facts.filter((d) => d.origin === "study" && names.includes(d.name));
  if (!study.length) return catalog;
  const entries = (await getStudyManifest()).filter((e) => study.some((d) => d.name === e.name));
  const meta = await loadStudySources(entries);
  for (const d of study) {
    const m = meta.get(d.name);
    if (!m) continue;
    d.columnTypes = m.columnTypes;
    d.dimensions = m.dimensions;
    d.columnCoverage = m.coverage;
    if (m.quality && !d.notes.some((n) => n.startsWith("Teste de conteúdo"))) {
      d.temporalOk = m.quality.temporalOk;
      d.notes.push(...qualityNotes(m.quality, translator("pt")));
      for (const lang of ["en", "fr"] as const) {
        const text = (d.i18n ??= {})[lang] ?? (d.i18n[lang] = {});
        text.coverage_notes = [...(text.coverage_notes ?? []), ...qualityNotes(m.quality, translator(lang))];
      }
    }
  }
  return catalog;
}

/** Nomes de dataset citados num corpo de requisição (campos `dataset` e `datasets`, em qualquer nível). */
export function referencedDatasets(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || !value || typeof value !== "object") return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "dataset" && typeof v === "string") {
      if (!out.includes(v)) out.push(v);
    } else if (k === "datasets" && Array.isArray(v)) {
      for (const x of v) if (typeof x === "string" && !out.includes(x)) out.push(x);
    } else if (typeof v === "object") {
      referencedDatasets(v, out, depth + 1);
    }
  }
  return out.slice(0, 10);
}

export class CatalogError extends I18nError {
  constructor(key: string, vars?: Vars) {
    super(key, vars);
    this.name = "CatalogError";
  }
}

/** Confere dataset, métrica e dimensão contra o catálogo (os enums do zod não cruzam campos). */
export function resolveFact(
  catalog: Catalog,
  dataset: string,
  metric?: string,
  dimension?: string,
): DatasetInfo {
  const info = catalog.facts.find((d) => d.name === dataset);
  if (!info) throw new CatalogError("Dataset desconhecido: {fonte}.", { fonte: dataset });
  if (metric && !(metric in info.metrics)) {
    throw new CatalogError("A métrica {metrica} não existe em {fonte}. Disponíveis: {lista}.", { metrica: metric, fonte: dataset, lista: Object.keys(info.metrics).join(", ") });
  }
  if (dimension && !(dimension in info.dimensions)) {
    throw new CatalogError("A dimensão {dimensao} não existe em {fonte}. Disponíveis: {lista}.", {
      dimensao: dimension,
      fonte: dataset,
      lista: Object.keys(info.dimensions).join(", ") || "-",
    });
  }
  return info;
}
