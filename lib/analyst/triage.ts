/**
 * Triagem do Analista (PRD seção 8.2). O modelo classifica a pergunta (tipo, fontes, campos,
 * mecanismo); estas regras conferem cada critério contra o catálogo e decidem o veredito.
 * Funções puras: recebem o catálogo e as contagens já lidas, não consultam o banco.
 */

import { LOCALE, m, translator, type Lang, type T } from "../i18n/index.ts";
import type { Catalog, DatasetInfo } from "../catalog.ts";
import { outsideSource } from "../chat/fontes.ts";

export const QUESTION_TYPES = ["lookup", "comparison", "association", "causal", "prediction"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const VERDICTS = ["direto", "reformular", "inviavel", "estudo"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT_LABEL: Record<Verdict, string> = {
  direto: m("Responder direto"),
  reformular: m("Reformular"),
  inviavel: m("Inviável com estes dados"),
  estudo: m("Estudo"),
};

export type Grain = "none" | "day" | "month" | "year";

export type FieldKind = "metric" | "dimension" | "attribute" | "column";
/** Para que o campo entra na resposta: só o que é indispensável ao cálculo, ao filtro ou ao agrupamento. */
export type UseRole = "calculo" | "filtro" | "agrupamento";
export type Use = { dataset: string; kind: FieldKind; name: string; role?: UseRole };
export type Crossing = "none" | "spatial" | "temporal" | "spatiotemporal";

export type TriageInput = {
  question: string;
  question_type: QuestionType;
  datasets: string[];
  uses: Use[];
  filters: { dataset: string; dimension: string; value: string }[];
  /** fontes inteiras que a pergunta pede e não existem (clima, tráfego, população, renda) */
  missing_sources: string[];
  /** colunas que a pergunta pede diretamente e não existem nas fontes (área em m², custo real) */
  missing_columns: string[];
  period?: { from?: string; to?: string };
  /** fontes a que o período se aplica; ausente ou vazio = todas */
  period_datasets?: string[];
  time_grain: Grain;
  crossing: Crossing;
  compares_areas: boolean;
  /**
   * O que a pergunta mede ao comparar áreas: "contagem" (quantos, mais possuem, maior número),
   * "taxa" (por km², por km de via, densidade, proporcionalmente) ou "indefinido". Ausente = indefinido.
   */
  measure?: Measure;
  mechanism: string | null;
  assigns_blame: boolean;
  alternatives: string[];
};

export type CheckStatus = "ok" | "aviso" | "falha";
export type Measure = "contagem" | "taxa" | "indefinido";

export type TriageCheck = {
  id: CriterionId;
  label: string;
  status: CheckStatus;
  detail: string;
  /** veredito que a falha impõe */
  forces?: Exclude<Verdict, "direto" | "estudo">;
};

export const CRITERIA = {
  tipo: "Tipo de pergunta",
  mecanismo: "Mecanismo plausível",
  dados: "Dados existem",
  espacial: "Sobreposição espacial",
  temporal: "Sobreposição temporal",
  granularidade: "Granularidade compatível",
  cobertura: "Cobertura e qualidade",
  amostra: "Tamanho de amostra",
  confundidores: "Confundidores óbvios",
  etica: "Ética e escopo",
} as const;
export type CriterionId = keyof typeof CRITERIA;

export type TriageResult = {
  question: string;
  questionType: QuestionType;
  verdict: Verdict;
  verdictLabel: string;
  summary: string;
  checks: TriageCheck[];
  alternatives: string[];
  /** exigências que o plano ou a resposta devem cumprir (normalização, ressalvas) */
  requirements: string[];
  /** maior nível de confiança que o resultado pode alcançar */
  confidenceCeiling: "Descritivo" | "Associação fraca" | "Associação consistente";
  next: string;
  /** a ficha em linguagem natural (cartão "Entendi assim"), montada em código */
  understood: string[];
};

const ROLE_LABEL: Record<UseRole, string> = { calculo: m("no cálculo"), filtro: m("como filtro"), agrupamento: m("para agrupar") };
const CROSSING_LABEL: Record<Crossing, string> = {
  none: "",
  spatial: m("no mesmo lugar"),
  temporal: m("no mesmo período"),
  spatiotemporal: m("no mesmo lugar e período"),
};
const GRAIN_LABEL: Record<Grain, string> = { none: "", day: m("por dia"), month: m("por mês"), year: m("por ano") };

/** Ficha da pesquisa em frases curtas, para o usuário conferir o que foi entendido. */
export function describeUnderstanding(catalog: Catalog, input: TriageInput, lang: Lang = "pt"): string[] {
  const t = translator(lang);
  const and = ` ${t("e")} `;
  const title = (name: string) => catalog.datasets.find((d) => d.name === name)?.title ?? name;
  const lines = [t("Fontes: {lista}.", { lista: input.datasets.map(title).join(and) || t("nenhuma") })];
  const uses = input.uses.filter((u) => u.role);
  if (uses.length) lines.push(t("Campos: {lista}.", { lista: uses.map((u) => `${u.name} ${t(ROLE_LABEL[u.role!])}`).join("; ") }));
  if (input.filters.length) lines.push(t("Filtros: {lista}.", { lista: input.filters.map((f) => `${f.dimension} = ${f.value}`).join("; ") }));
  if (input.period?.from || input.period?.to) {
    const p =
      input.period.from === input.period.to
        ? (input.period.from ?? "")
        : t("{de} a {ate}", { de: input.period.from ?? t("início"), ate: input.period.to ?? t("hoje") });
    const scope = input.period_datasets?.length ? ` (${t("em {lista}", { lista: input.period_datasets.map(title).join(and) })})` : "";
    lines.push(t("Período: {periodo}.", { periodo: `${p}${scope}` }));
  }
  const how = [CROSSING_LABEL[input.crossing], GRAIN_LABEL[input.time_grain]].filter(Boolean).map((x) => t(x)).join(", ");
  if (how) lines.push(t("Recorte: {recorte}.", { recorte: how }));
  return lines;
}

/** Abaixo disto a coluna não sustenta ranking nem cruzamento: reformular. */
export const COVERAGE_FAIL = 0.1;
/** Abaixo disto a resposta leva ressalva obrigatória. */
export const COVERAGE_WARN = 0.5;
/** Mínimo de eventos por grupo para qualquer coisa além de descrição (PRD 8.5). */
export const MIN_SAMPLE = 30;
/** Meses mínimos de sobreposição para cruzar duas fontes no tempo. */
export const MIN_OVERLAP_MONTHS = 12;

const GRAIN_ORDER: Record<Exclude<Grain, "none">, number> = { day: 0, month: 1, year: 2 };

// Rede de segurança para a classificação do modelo: palavras que indicam causa, previsão ou relação,
// em português, inglês e francês (a pergunta pode vir em qualquer dos três idiomas do site).
const CAUSAL = new RegExp(
  [
    // pt
    String.raw`\b(causa|causou|causam|provoc|danific|explica|culpa|por ?que\b|porqu|leva a|levam a|levou a|impact|influenc|afeta|afetou|fazem? (com que|aumentar|cair))`,
    // en
    String.raw`\b(caus(e|es|ed|ing)|because of|why\b|lead(s)? to|led to|result(s|ed)? in|due to|blame|damag(e|es|ed|ing)|affect(s|ed)?|effect of|driv(e|es|en|ing) )`,
    // fr
    String.raw`\b(caus(e|ent|é)|provoqu|pourquoi|à cause|entraîn|endommag|influen|affect|faute|responsab|explique)`,
  ].join("|"),
  "i",
);
const PREDICTION = new RegExp(
  [
    String.raw`\b(prev(er|ê|eem|isão|isões|iste)|daqui a|no futuro|vai (haver|acontecer|aumentar|cair)|antecip)`,
    String.raw`\b(predict|forecast|in the future|will (there|happen|increase|decrease|rise|fall)|anticipat|next year)`,
    String.raw`\b(prédi|prévoir|prévision|dans le futur|à l'avenir|va (y avoir|augmenter|baisser)|anticip|l'an prochain)`,
  ].join("|"),
  "i",
);
const ASSOCIATION = new RegExp(
  [
    String.raw`\b(relação|relacion|associa|correla|coincid|juntos|juntas|acaso|fora do padrão|anomal)`,
    String.raw`\b(relationship|related|relation|associat|correlat|coincid|together|by chance|unusual|anomal|outlier)`,
    String.raw`\b(lien|relié|associ|corrél|coïncid|ensemble|hasard|inhabituel|anomal)`,
  ].join("|"),
  "i",
);

const RANK: Record<QuestionType, number> = { lookup: 0, comparison: 1, association: 2, prediction: 3, causal: 4 };

export function detectQuestionType(question: string): QuestionType | null {
  if (CAUSAL.test(question)) return "causal";
  if (PREDICTION.test(question)) return "prediction";
  if (ASSOCIATION.test(question)) return "association";
  return null;
}

/** Só sobe o tipo informado pelo modelo quando o texto deixa claro que é mais que consulta. */
export function effectiveType(declared: QuestionType, question: string): QuestionType {
  const detected = detectQuestionType(question);
  if (!detected || RANK[declared] >= RANK.association) return declared;
  return RANK[detected] > RANK[declared] ? detected : declared;
}

function monthIndex(date: string): number {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7) || "1") - 1;
}

function periodBounds(p?: { from?: string; to?: string }): [number | null, number | null] {
  const from = p?.from ? monthIndex(p.from.length === 4 ? `${p.from}-01` : p.from) : null;
  const to = p?.to ? monthIndex(p.to.length === 4 ? `${p.to}-12` : p.to) : null;
  return [from, to];
}

function datasetBounds(d: DatasetInfo): [number, number] | null {
  return d.tMin && d.tMax ? [monthIndex(d.tMin), monthIndex(d.tMax)] : null;
}

function overlapMonths(a: [number, number], b: [number, number]): number {
  return Math.min(a[1], b[1]) - Math.max(a[0], b[0]) + 1;
}

function pct(v: number, lang: Lang = "pt"): string {
  return `${(v * 100).toLocaleString(LOCALE[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

/** Contagens por filtro, lidas dos sinais (cidade, total do período). */
export type FilterCounts = Record<string, number | null>;
export const filterKey = (f: { dataset: string; dimension: string; value: string }) =>
  `${f.dataset}|${f.dimension}|${f.value}`;

/**
 * Células H3 res. 9 com registro das duas fontes de cada par (Roadmap P1-06), medidas nos sinais
 * no período da pergunta. É a amostra real de um estudo "no mesmo lugar": duas fontes que cobrem a
 * cidade inteira podem quase não se encontrar.
 */
export type PairOverlap = Record<string, number | null>;
export const pairKey = (a: string, b: string) => [a, b].sort().join("|");

/** Eixos comuns do núcleo: existem em toda fonte localizada (ward, célula, trecho) e datada. */
export const CORE_AXES = new Set(["ward", "h3_9", "h3", "cell", "celula", "centreline_id", "t_start", "t_end", "period", "date", "data", "month", "mes", "year", "ano", "lat", "lon", "location", "localizacao"]);

const DATE_LIKE = /(^|_)(date|data|dt|year|ano|month|mes)$|^(date|data)_|_(date|data)_/i;

export function isAxis(info: DatasetInfo, name: string): boolean {
  const n = name.toLowerCase();
  return CORE_AXES.has(n) || info.axisColumns.includes(name) || DATE_LIKE.test(n);
}

/** Itens de "missing" que não são dados: padrões e taxas são calculados pelas ferramentas. */
const ANALYTIC = /padr[aã]o|anomal|fora_do|tend[eê]ncia/i;
/** Itens de "missing" que são resolução de tempo: o critério de granularidade cuida deles. */
const TIME_RESOLUTION = /mensal|m[eê]s|month|di[aá]ri|por dia|semana|precis[aã]o/i;

/**
 * Campos de "uses" que não existem no catálogo, com os nomes válidos de cada fonte. A ferramenta
 * devolve isso como erro para o modelo corrigir; dado que não existe vai em missing_columns.
 */
export function invalidUses(catalog: Catalog, input: Pick<TriageInput, "uses">): string | null {
  // Mensagem para o modelo corrigir a chamada: fica em português.
  const bad = input.uses.filter((u) => {
    const info = catalog.facts.find((d) => d.name === u.dataset);
    return info && !(u.kind !== "metric" && isAxis(info, u.name)) && !resolveField(info, u);
  });
  if (!bad.length) return null;
  const valid = [...new Set(bad.map((u) => u.dataset))].map((name) => {
    const d = catalog.facts.find((x) => x.name === name)!;
    return `${name}: métricas [${Object.keys(d.metrics).join(", ")}], dimensões [${Object.keys(d.dimensions).join(", ") || "nenhuma"}], atributos [${Object.keys(d.attributes).join(", ") || "nenhum"}], colunas [${Object.keys(d.columns).join(", ") || "nenhuma"}]`;
  });
  return (
    `Campos inexistentes em uses: ${bad.map((u) => `${u.dataset}.${u.name}`).join(", ")}. Nomes válidos: ${valid.join("; ")}. ` +
    "Se o campo não é indispensável ao cálculo, tire-o de uses. Se é indispensável e não existe, coloque-o em missing_columns."
  );
}

/**
 * Campo do catálogo pelo nome ou pela coluna de origem (o modelo às vezes usa a coluna).
 * Devolve a chave de cobertura: nome da dimensão ou do atributo, ou o nome da coluna documentada.
 */
export function resolveField(info: DatasetInfo, u: { kind: FieldKind; name: string }): string | null {
  if (u.kind === "metric") return u.name in info.metrics ? u.name : null;
  if (u.kind !== "column") {
    for (const pool of [info.dimensions, info.attributes]) {
      if (u.name in pool) return u.name;
      const byColumn = Object.entries(pool).find(([, col]) => col === u.name);
      if (byColumn) return byColumn[0];
    }
  }
  // Qualquer coluna documentada no manifesto pode entrar num cálculo (via run_query).
  return u.name in info.columns ? u.name : null;
}

/** O período da pergunta vale para esta fonte? (ex.: só para o recapeamento, não para o estado atual das pontes) */
export function periodApplies(input: Pick<TriageInput, "period_datasets">, dataset: string): boolean {
  return !input.period_datasets?.length || input.period_datasets.includes(dataset);
}

export function evaluateTriage(
  catalog: Catalog,
  input: TriageInput,
  counts: FilterCounts = {},
  lang: Lang = "pt",
  overlap: PairOverlap = {},
): TriageResult {
  const t: T = translator(lang);
  const pc = (v: number) => pct(v, lang);
  const checks: TriageCheck[] = [];
  const requirements: string[] = [];
  const add = (c: Omit<TriageCheck, "label">) => checks.push({ ...c, label: CRITERIA[c.id] });

  // 1. Tipo de pergunta
  const type = effectiveType(input.question_type, input.question);
  const isStudy = type === "association" || type === "causal" || type === "prediction";
  const mechanism = input.mechanism?.trim() || null;
  const typeNote = type !== input.question_type ? ` ${t("(o texto indica {tipo}; classificação ajustada pelas regras)", { tipo: type })}` : "";
  if (type === "causal") {
    add(
      mechanism
        ? { id: "tipo", status: "aviso", detail: t("Pergunta causal{nota}: será tratada como associação; a plataforma não afirma causa.", { nota: typeNote }) }
        : { id: "tipo", status: "falha", forces: "reformular", detail: t("Pergunta causal sem mecanismo{nota}: os dados só mostram associação.", { nota: typeNote }) },
    );
  } else if (type === "prediction") {
    add({ id: "tipo", status: "ok", detail: t("Previsão{nota}: estudo de antecedência (lead_lag), sem prometer previsão.", { nota: typeNote }) });
  } else {
    add({ id: "tipo", status: "ok", detail: `${type === "association" ? t("Associação") : type === "comparison" ? t("Comparação") : t("Consulta")}${typeNote}.` });
  }

  // 2. Mecanismo: só quando a pergunta relaciona duas fontes ou mais
  if (isStudy && input.datasets.length >= 2) {
    add(
      mechanism
        ? { id: "mecanismo", status: "ok", detail: mechanism }
        : { id: "mecanismo", status: "falha", forces: "reformular", detail: t("Nenhum motivo físico, operacional ou econômico liga as fontes: qualquer correlação seria acaso.") },
    );
  }

  // 3. Dados existem
  const infos: DatasetInfo[] = [];
  const unknown: string[] = [];
  for (const name of input.datasets) {
    const info = catalog.facts.find((d) => d.name === name);
    if (info) infos.push(info);
    else unknown.push(name);
  }
  for (const u of input.uses) {
    const info = catalog.facts.find((d) => d.name === u.dataset);
    if (!info) {
      if (!unknown.includes(u.dataset)) unknown.push(u.dataset);
      continue;
    }
    if (u.kind !== "metric" && isAxis(info, u.name)) continue;
    if (!resolveField(info, u)) unknown.push(`${u.dataset}.${u.name}`);
  }
  const coarseGrain =
    input.time_grain !== "none" &&
    input.datasets.some((n) => {
      const d = catalog.facts.find((x) => x.name === n);
      return d && GRAIN_ORDER[d.granularity] > GRAIN_ORDER[input.time_grain as keyof typeof GRAIN_ORDER];
    });
  const clean = (items: string[]) =>
    items
      .map((m) => m.trim())
      .filter((m) => m && !ANALYTIC.test(m) && !(coarseGrain && TIME_RESOLUTION.test(m)));
  const missingSources = input.missing_sources.map((m) => m.trim()).filter(Boolean);
  const missingColumns = clean(input.missing_columns);
  // Num estudo, coluna ausente não impede testar a associação com o que existe; fonte ausente impede.
  const studyColumnsOnly = isStudy && missingSources.length === 0 && unknown.length === 0 && missingColumns.length > 0;
  const missing = studyColumnsOnly ? [...missingSources] : [...missingSources, ...missingColumns];
  missing.push(...unknown);
  if (missing.length) {
    // Num estudo com fontes escolhidas, o que existe na plataforma mas ficou de fora é dito assim.
    const outside: string[] = [];
    const absent: string[] = [];
    for (const m of missing) {
      const d = catalog.outside?.length ? outsideSource(m, catalog.outside) : null;
      if (!d) absent.push(m);
      else if (!outside.includes(d.title)) outside.push(d.title);
    }
    const parts = [
      outside.length ? t("Fora das fontes do estudo: {lista} (adicione no topo da tela).", { lista: outside.join("; ") }) : "",
      absent.length ? t("Não existe na plataforma: {lista}.", { lista: absent.join("; ") }) : "",
    ].filter(Boolean);
    add({ id: "dados", status: "falha", forces: "inviavel", detail: parts.join(" ") });
  } else if (infos.length === 0) {
    add({ id: "dados", status: "falha", forces: "inviavel", detail: t("A pergunta não usa nenhuma fonte do catálogo.") });
  } else if (studyColumnsOnly) {
    add({ id: "dados", status: "aviso", detail: t("Os dados não medem {lista}: o estudo testa só a associação entre as fontes, não esse efeito.", { lista: missingColumns.join("; ") }) });
    requirements.push(t("Deixar claro que não há medida de {lista}.", { lista: missingColumns.join("; ") }));
  } else {
    add({ id: "dados", status: "ok", detail: t("Fontes: {lista}.", { lista: infos.map((d) => d.title).join(", ") }) });
  }

  // 4. Sobreposição espacial
  const spatial = input.crossing === "spatial" || input.crossing === "spatiotemporal";
  if (spatial) {
    const noGeo = infos.filter((d) => d.strategy === "none");
    if (noGeo.length) {
      add({ id: "espacial", status: "falha", forces: "inviavel", detail: t("{fontes} não tem localização: não entra em cruzamento espacial.", { fontes: noGeo.map((d) => d.title).join(", ") }) });
    } else {
      const low = infos.filter((d) => d.spatialCoverage !== null && d.spatialCoverage < 0.9);
      add(
        low.length
          ? { id: "espacial", status: "aviso", detail: t("Localização parcial: {lista}.", { lista: low.map((d) => `${d.title} ${pc(d.spatialCoverage!)}`).join(", ") }) }
          : { id: "espacial", status: "ok", detail: t("Todas as fontes têm localização no eixo H3/ward.") },
      );
      // Amostra real de um estudo no mesmo lugar: células com as duas fontes.
      const few: string[] = [];
      const none: string[] = [];
      for (let i = 0; i < infos.length; i++)
        for (let j = i + 1; j < infos.length; j++) {
          const n = overlap[pairKey(infos[i].name, infos[j].name)];
          if (n === undefined || n === null) continue;
          const label = t("{a} e {b}: {n} células", { a: infos[i].title, b: infos[j].title, n: n.toLocaleString(LOCALE[lang]) });
          if (n === 0) none.push(label);
          else if (n < MIN_SAMPLE) few.push(label);
        }
      if (none.length) {
        add({ id: "espacial", status: "falha", forces: "reformular", detail: t("As fontes não aparecem na mesma célula H3 no período ({lista}).", { lista: none.join("; ") }) });
      } else if (few.length && isStudy) {
        add({ id: "espacial", status: "aviso", detail: t("Poucas células com as duas fontes ({lista}; mínimo {min}): base pequena para estudo no mesmo lugar.", { lista: few.join("; "), min: MIN_SAMPLE }) });
        requirements.push(t("Poucas células em comum: a prévia deve confirmar se há base antes do estudo completo."));
      }
    }
  }

  // 5. Sobreposição temporal
  const [qFrom, qTo] = periodBounds(input.period);
  const outside: string[] = [];
  const partial: string[] = [];
  for (const d of infos) {
    const b = datasetBounds(d);
    if (!b || (qFrom === null && qTo === null) || !periodApplies(input, d.name)) continue;
    const from = qFrom ?? b[0];
    const to = qTo ?? b[1];
    const span = `${d.title} (${t("{de} a {ate}", { de: d.tMin?.slice(0, 7) ?? "", ate: d.tMax?.slice(0, 7) ?? "" })})`;
    if (to < b[0] || from > b[1]) outside.push(span);
    else if (from < b[0] || to > b[1]) partial.push(span);
  }
  const temporal = input.crossing === "temporal" || input.crossing === "spatiotemporal";
  let temporalFail = false;
  if (outside.length) {
    temporalFail = true;
    add({ id: "temporal", status: "falha", forces: "inviavel", detail: t("O período pedido fica fora da cobertura de {lista}.", { lista: outside.join(", ") }) });
  } else if (temporal && infos.length >= 2) {
    const bounds = infos.map(datasetBounds).filter((b): b is [number, number] => Boolean(b));
    let worst = Infinity;
    for (let i = 0; i < bounds.length; i++)
      for (let j = i + 1; j < bounds.length; j++) worst = Math.min(worst, overlapMonths(bounds[i], bounds[j]));
    if (worst < MIN_OVERLAP_MONTHS) {
      temporalFail = true;
      add({ id: "temporal", status: "falha", forces: "inviavel", detail: t("As fontes se sobrepõem por {n} mês(es); o mínimo é {min}.", { n: Math.max(worst, 0), min: MIN_OVERLAP_MONTHS }) });
    }
  }
  if (!temporalFail && (temporal || input.period)) {
    add(
      partial.length
        ? { id: "temporal", status: "aviso", detail: t("Cobertura só em parte do período: {lista}.", { lista: partial.join(", ") }) }
        : { id: "temporal", status: "ok", detail: t("Os períodos se sobrepõem.") },
    );
  }

  // 6. Granularidade
  if (input.time_grain !== "none") {
    const coarse = infos.filter((d) => GRAIN_ORDER[d.granularity] > GRAIN_ORDER[input.time_grain as keyof typeof GRAIN_ORDER]);
    add(
      coarse.length
        ? {
            id: "granularidade",
            status: "falha",
            forces: "reformular",
            detail: ((lista: string) =>
              input.time_grain === "day" ? t("{lista}: não suporta análise por dia.", { lista }) : t("{lista}: não suporta análise por mês.", { lista }))(
              coarse
                .map((d) => (d.granularity === "year" ? t("{fonte} só tem data por ano", { fonte: d.title }) : t("{fonte} só tem data por mês", { fonte: d.title })))
                .join("; "),
            ),
          }
        : { id: "granularidade", status: "ok", detail: t("As fontes têm a resolução de tempo pedida.") },
    );
  }

  // 7. Cobertura das colunas usadas
  const coverageNotes: string[] = [];
  let coverageFail = false;
  for (const u of input.uses) {
    if (u.kind === "metric") continue;
    const info = infos.find((d) => d.name === u.dataset);
    const field = info && resolveField(info, u);
    const cov = field ? info.columnCoverage[field] : undefined;
    if (cov === undefined) continue;
    if (cov < COVERAGE_FAIL) {
      coverageFail = true;
      coverageNotes.push(t("{campo} preenchido em {pct} de {fonte}: não é representativo", { campo: u.name, pct: pc(cov), fonte: info!.title }));
    } else if (cov < COVERAGE_WARN) {
      coverageNotes.push(t("{campo} preenchido em {pct} de {fonte}", { campo: u.name, pct: pc(cov), fonte: info!.title }));
    }
  }
  if (coverageNotes.length) {
    add({ id: "cobertura", status: coverageFail ? "falha" : "aviso", forces: coverageFail ? "reformular" : undefined, detail: `${coverageNotes.join("; ")}.` });
    requirements.push(t("Citar a cobertura: {lista}.", { lista: coverageNotes.join("; ") }));
  } else if (input.uses.some((u) => u.kind !== "metric")) {
    add({ id: "cobertura", status: "ok", detail: t("As colunas usadas estão preenchidas na maior parte dos registros.") });
  }

  // 8. Tamanho de amostra
  const small: string[] = [];
  const empty: string[] = [];
  for (const f of input.filters) {
    const n = counts[filterKey(f)];
    if (n === undefined) continue;
    if (n === null || n === 0) empty.push(`${f.dimension} = ${f.value}`);
    else if (n < MIN_SAMPLE) small.push(`${f.dimension} = ${f.value} (${n.toLocaleString(LOCALE[lang])})`);
  }
  if (empty.length) {
    add({ id: "amostra", status: "falha", forces: "reformular", detail: t("Nenhum registro para {lista}: confira o valor exato da dimensão.", { lista: empty.join(", ") }) });
  } else if (small.length) {
    add({ id: "amostra", status: "aviso", detail: t("Menos de {n} registros em {lista}: só leitura descritiva, sem estatística inferencial.", { n: MIN_SAMPLE, lista: small.join(", ") }) });
    requirements.push(t("Amostra pequena ({lista}): apresentar só contagens.", { lista: small.join(", ") }));
  } else if (input.filters.length) {
    add({ id: "amostra", status: "ok", detail: t("Pelo menos {n} registros em cada grupo filtrado.", { n: MIN_SAMPLE }) });
  }

  // 9. Confundidores. Nos estudos espaciais a normalização é obrigatória (a revisão crítica
  // compara áreas). Na consulta direta vale o que a pergunta pede: quem pergunta "quais wards
  // mais possuem" quer a contagem; normalizar só quando a pergunta pede densidade ou proporção.
  if (input.compares_areas || (isStudy && spatial)) {
    const roads = infos.some((d) => d.strategy === "line" || d.name === "utility_cut_permits");
    const how = roads ? t("por km de via") : t("por km² ou por ponto de endereço");
    if (isStudy && spatial) {
      add({ id: "confundidores", status: "aviso", detail: t("Áreas maiores têm mais de tudo: comparar {como}, não em contagem bruta.", { como: how }) });
      requirements.push(t("Normalizar {como}.", { como: how }));
    } else if (input.measure === "taxa") {
      add({ id: "confundidores", status: "ok", detail: t("A pergunta pede taxa: comparar {como}.", { como: how }) });
      requirements.push(t("Normalizar {como}.", { como: how }));
    } else {
      add({ id: "confundidores", status: "aviso", detail: t("A pergunta pede contagem: áreas maiores tendem a ter mais, o que vale uma frase de aviso; a versão {como} fica como sugestão.", { como: how }) });
      requirements.push(t("Responder em contagem bruta, sem normalizar, e avisar em uma frase que áreas maiores tendem a ter mais."));
    }
  }

  // 10. Ética e escopo
  if (input.assigns_blame) {
    add({ id: "etica", status: "falha", forces: "reformular", detail: t("A pergunta atribui intenção ou culpa a pessoas ou empresas; os dados só medem volumes e prazos.") });
  }

  // Veredito: julgamento de pessoas ou empresas > inviável > reformular > estudo > direto.
  // A pergunta que atribui culpa é reformulada mesmo que faltem dados para "provar" a culpa.
  const forced = checks.filter((c) => c.status === "falha").map((c) => c.forces);
  const verdict: Verdict = input.assigns_blame
    ? "reformular"
    : forced.includes("inviavel")
    ? "inviavel"
    : forced.includes("reformular")
      ? "reformular"
      : isStudy
        ? "estudo"
        : "direto";

  const smallSample = small.length > 0;
  const confidenceCeiling: TriageResult["confidenceCeiling"] =
    !isStudy || smallSample ? "Descritivo" : coverageNotes.length ? "Associação fraca" : "Associação consistente";

  const failures = checks.filter((c) => c.status === "falha");
  const summary =
    verdict === "direto"
      ? t("Consulta direta: pode ser respondida com as ferramentas de consulta.")
      : verdict === "estudo"
        ? type === "prediction"
          ? t("Estudo de antecedência viável; segue para o plano de análise.")
          : t("Estudo de associação viável; segue para o plano de análise.")
        : failures.map((c) => c.detail).join(" ");

  // Instrução para o modelo: fica em português (o modelo responde no idioma do usuário).
  const next = {
    direto: "Responda agora com as ferramentas de consulta, cumprindo as exigências listadas.",
    estudo: "Chame analysis_plan com a pergunta reformulada como associação testável.",
    reformular: "Não responda à pergunta original. Explique o problema em uma frase; as alternativas já aparecem como botões.",
    inviavel: "Não responda à pergunta original. Diga em uma frase o que falta; as alternativas já aparecem como botões.",
  }[verdict];

  return {
    question: input.question,
    questionType: type,
    verdict,
    verdictLabel: VERDICT_LABEL[verdict],
    summary,
    checks,
    alternatives: input.alternatives.slice(0, 3),
    requirements,
    confidenceCeiling,
    next,
    understood: describeUnderstanding(catalog, input, lang),
  };
}
