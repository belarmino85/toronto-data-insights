import "server-only";

import type { Catalog } from "../catalog.ts";
import { I18nError, translator, type Lang, type T, type Vars } from "../i18n/index.ts";
import { runAnalyticQuery } from "../db/connection.ts";
import { resolveDbSource } from "../db/source.ts";
import { BUDGET, buildPlan, type Method, type PlanInput, type PlanResult, type SpatialUnit } from "./plan.ts";
import { primaryPValue, reviewStudy, type Level, type Review, type ReviewInput } from "./review.ts";
import { anomalies, coOccurrence, correlate, h3Parent, leadLag, toMatrix, type UnitPeriodCount } from "./stats.ts";
import { lastDay, normalizerSql, periodDate, periodIndex, periodLabel, signalsSql } from "./study_sql.ts";

/**
 * Prévia e execução de um plano aprovado (PRD seções 8.4, 8.8 e 8.9). Tudo determinístico:
 * o SQL agrega `signals` por unidade e período com parâmetros (nenhum texto do modelo vira SQL),
 * e a estatística roda em `stats.ts` com semente fixa.
 */

export type StudyMode = "preview" | "full";

export type StudyQuery = { label: string; sql: string; params: (string | number)[]; rows: number; elapsedMs: number };

type Base = {
  mode: StudyMode;
  method: Method;
  component: string;
  sample: { strategy: string; detail: string } | null;
  /** Soma da métrica lida em cada fonte (para contagens, número de registros). */
  records: { dataset: string; metric: string; value: number }[];
  warnings: string[];
  caveats: string[];
  /** nível de confiança decidido pela revisão crítica (review.ts) */
  level: Level;
  review?: Review;
  queries: StudyQuery[];
  dataVersion: string;
  elapsedMs: number;
  cached: boolean;
};

export type StudyResult = Base &
  (
    | {
        method: "co_occurrence";
        co: {
          observed: number;
          expected: number;
          lift: number | null;
          chanceRange: [number | null, number | null] | null;
          pValue: number | null;
          unitsWithA: number;
          unitsWithBoth: number;
          windowLabel: string;
          a: string;
          b: string;
          byPeriod: { period: string; observed: number; expected: number }[];
          /** a mesma coocorrência em células maiores (H3 res. 8), para ver se o efeito depende da escala */
          coarser?: { res: number; observed: number; lift: number | null; chanceRange: [number | null, number | null]; pValue: number | null } | null;
        };
      }
    | {
        method: "lead_lag";
        lag: { a: string; b: string; unitLabel: string; units: number; periods: number; bestLag: number | null; bestR: number | null; bestPValue?: number | null; maxHi?: number | null; lags: { lag: number; r: number | null; lo: number | null; hi: number | null }[] };
      }
    | {
        method: "correlate";
        corr: { x: string; y: string; normalizeLabel: string; rho: number | null; interval: [number | null, number | null] | null; pValue: number | null; n: number; blocks?: number | null; points: { unit: string; x: number; y: number }[] };
      }
    | {
        method: "anomalies";
        anom: { source: string; tested: number; flagged: number; aboveThreshold?: number; items: { unit: string; period: string; value: number; baseline: number; lastYear: number | null; score: number; qValue?: number }[]; series: { unit: string; points: { period: string; value: number }[] } | null };
      }
    | { method: "descriptive"; desc: { source: string; normalizeLabel: string; items: { unit: string; value: number; rate: number | null }[] } }
  );

export class StudyError extends I18nError {
  constructor(key: string, vars?: Vars) {
    super(key, vars);
    this.name = "StudyError";
  }
}

// --------------------------------------------------------------------------- SQL

// --------------------------------------------------------------------------- execução

const cache = new Map<string, StudyResult>();
const CACHE_MAX = 100;

async function dataVersion(): Promise<string> {
  return (await resolveDbSource()).version;
}

/**
 * Revalida o plano no servidor e roda a prévia ou o estudo completo. O plano chega do cliente,
 * então nada dele é confiado: `buildPlan` refaz as validações e o custo a partir do catálogo.
 */
export async function runStudy(
  catalog: Catalog,
  spec: PlanInput,
  mode: StudyMode,
  options: { approved?: { rowsFull: number; dbSecondsFull: number }; signal?: AbortSignal; lang?: Lang; sessionPValues?: number[] } = {},
): Promise<{ plan: PlanResult; result: StudyResult; pValue: number | null }> {
  const lang = options.lang ?? "pt";
  const plan = buildPlan(catalog, spec, lang);
  if (mode === "full") {
    if (!options.approved) throw new StudyError("A execução completa precisa da aprovação do custo exibido.");
    if (!plan.cost.withinBudget) throw new StudyError("Custo estimado de {s} s acima do limite de {max} s por consulta.", { s: plan.cost.dbSecondsFull, max: BUDGET.dbSecondsPerQuery });
    // Tolerância de 10% para os dados crescerem entre a aprovação e a execução.
    if (plan.cost.rowsFull > options.approved.rowsFull * 1.1 || plan.cost.dbSecondsFull > options.approved.dbSecondsFull * 1.1 + 0.1) {
      throw new StudyError("O custo mudou desde a aprovação: gere a prévia de novo e aprove o novo valor.");
    }
  }
  const version = await dataVersion();
  const key = JSON.stringify([plan.spec, mode, version, lang]);
  const t = translator(lang);
  // O cache guarda a execução; a revisão é refeita a cada pedido porque depende dos testes da sessão.
  let executed = cache.get(key);
  let cached = true;
  if (!executed) {
    cached = false;
    const started = performance.now();
    executed = { ...(await execute(catalog, plan, mode, version, t, options.signal)), elapsedMs: Math.round(performance.now() - started) };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, executed);
  }
  // Revisão crítica (PRD 8.5): regras sobre o plano revalidado e os números, nunca sobre o texto.
  const input: ReviewInput = {
    mode,
    method: executed.method,
    spatialUnit: plan.spec.spatial_unit,
    normalize: plan.spec.normalize,
    co: executed.method === "co_occurrence" ? executed.co : undefined,
    lag: executed.method === "lead_lag" ? executed.lag : undefined,
    corr: executed.method === "correlate" ? executed.corr : undefined,
    anom: executed.method === "anomalies" ? executed.anom : undefined,
    sessionPValues: options.sessionPValues,
  };
  const review = reviewStudy(input, t);
  return { plan, result: { ...executed, level: review.level, review, cached }, pValue: primaryPValue(input) };
}

async function execute(catalog: Catalog, plan: PlanResult, mode: StudyMode, version: string, t: T, signal?: AbortSignal): Promise<StudyResult> {
  const spec = plan.spec;
  const unit = spec.spatial_unit as Exclude<SpatialUnit, "centreline">;
  const time = spec.time_unit;
  const preview = mode === "preview";
  const sample = preview ? plan.sample : null;
  const timeoutMs = preview ? BUDGET.dbSecondsPreview * 1000 : BUDGET.dbSecondsPerQuery * 1000;
  const queries: StudyQuery[] = [];
  const title = (name: string) => catalog.facts.find((d) => d.name === name)?.title ?? name;

  let fromIdx = periodIndex(spec.period.from, time);
  const toIdx = periodIndex(spec.period.to, time);
  if (sample?.kind === "recent") fromIdx = Math.max(fromIdx, toIdx - sample.periods + 1);
  const history = spec.method === "anomalies" ? 12 : 0;

  async function run(label: string, q: { sql: string; params: (string | number)[] }) {
    const r = await runAnalyticQuery(q.sql, { params: q.params, timeoutMs, signal });
    if (r.truncated) throw new StudyError("{consulta}: resultado grande demais para a análise; reduza o período ou use ward.", { consulta: label });
    queries.push({ label, sql: q.sql, params: q.params, rows: r.rows.length, elapsedMs: r.elapsedMs });
    return r.rows;
  }
  async function readSource(i: number): Promise<UnitPeriodCount[]> {
    const src = spec.sources[i];
    const rows = await run(
      `${title(src.dataset)} · ${src.metric}`,
      signalsSql(src, unit, time, periodDate(fromIdx - history, time), lastDay(toIdx, time), sample),
    );
    return rows.map((r) => ({ unit: String(r.unit), period: Number(r.p), n: Number(r.v) }));
  }

  const sources = await Promise.all(spec.sources.map((_, i) => readSource(i)));
  const records = spec.sources.map((s, i) => ({ dataset: s.dataset, metric: s.metric, value: Math.round(sources[i].reduce((t, r) => t + r.n, 0)) }));
  const label = (p: number) => periodLabel(p, time);
  const unitWord = unit === "h3_9" ? t("célula") : unit === "ward" ? t("ward") : t("cidade");
  const step = time === "year" ? 12 : 1;
  const base = {
    mode,
    component: plan.presentation.component,
    sample: sample ? { strategy: sample.strategy, detail: sample.detail } : null,
    records,
    warnings: [] as string[],
    caveats: [] as string[],
    level: "Descritivo" as Level,
    queries,
    dataVersion: version,
    elapsedMs: 0,
    cached: false,
  };
  if (preview) base.caveats.push(t("PRÉVIA: mostra o formato e a ordem de grandeza; sem teste contra o acaso e sem conclusão."));

  switch (spec.method) {
    case "co_occurrence": {
      const W = Math.round((spec.window?.months ?? 12) / step);
      const [a, b] = sources;
      const bAll = new Map<number, number>();
      for (const r of b) bAll.set(r.period, (bAll.get(r.period) ?? 0) + r.n);
      const bDomain = [...bAll].map(([period, n]) => ({ period, n }));
      const s = coOccurrence(a, b, bDomain, { window: W, permutations: preview ? 0 : 199, seed: 42 });
      // Sensibilidade de escala (PRD 8.5): o mesmo teste com as células agrupadas na célula-pai
      // H3 res. 8 (cerca de 7 células res. 9). Um efeito que só existe numa escala é frágil.
      let coarser: { res: number; observed: number; lift: number | null; chanceRange: [number | null, number | null]; pValue: number | null } | null = null;
      if (!preview && unit === "h3_9") {
        const up = (rows: UnitPeriodCount[]) => rows.map((r) => ({ ...r, unit: h3Parent(r.unit, 8) ?? r.unit }));
        const s8 = coOccurrence(up(a), up(b), bDomain, { window: W, permutations: 199, seed: 42 });
        coarser = { res: 8, observed: s8.observed, lift: s8.lift, chanceRange: s8.chanceRange, pValue: s8.pValue };
      }
      const periodWord = time === "year" ? (W === 1 ? t("ano") : t("anos")) : W === 1 ? t("mês") : t("meses");
      const windowLabel = t("mesma {unidade}, de 0 a {n} {periodo} depois", { unidade: unitWord, n: W, periodo: periodWord });
      if (s.observed < (preview ? 10 : 30)) {
        base.warnings.push(
          preview
            ? t("Quase nenhuma coocorrência na amostra ({n} pares): o estudo completo dificilmente terá base. Sugiro parar ou ampliar a janela.", { n: s.observed })
            : t("Só {n} pares: base pequena para qualquer conclusão.", { n: s.observed }),
        );
      }
      base.caveats.push(t("Par contado quando {b} ocorre na {janela} de {a}.", { b: title(spec.sources[1].dataset).toLowerCase(), janela: windowLabel, a: title(spec.sources[0].dataset).toLowerCase() }));
      if (time === "year") base.caveats.push(t("Com dados anuais, o mesmo ano inclui registros anteriores ao evento de referência."));
      base.caveats.push(t("Esperado ao acaso: cada registro da segunda fonte mantém a unidade e recebe um período sorteado da distribuição geral (permutação temporal)."));
      return {
        ...base,
        method: "co_occurrence",
        co: {
          observed: s.observed,
          expected: s.expected,
          lift: s.lift,
          chanceRange: preview ? null : s.chanceRange,
          pValue: preview ? null : s.pValue,
          unitsWithA: s.unitsWithA,
          unitsWithBoth: s.unitsWithBoth,
          windowLabel,
          a: title(spec.sources[0].dataset),
          b: title(spec.sources[1].dataset),
          byPeriod: s.byPeriod.map((r) => ({ ...r, period: label(r.period) })),
          coarser,
        },
      };
    }
    case "lead_lag": {
      const [a, b] = sources;
      const sum = (rows: UnitPeriodCount[]) => {
        const m = new Map<string, number>();
        for (const r of rows) m.set(r.unit, (m.get(r.unit) ?? 0) + r.n);
        return m;
      };
      const sa = sum(a);
      const sb = sum(b);
      const units = [...sa.keys()].filter((u) => (sa.get(u) ?? 0) > 0 && (sb.get(u) ?? 0) > 0).sort();
      const periods = Array.from({ length: toIdx - fromIdx + 1 }, (_, i) => fromIdx + i);
      const maxLag = Math.round((spec.window?.months ?? 6) / step);
      const s = leadLag(toMatrix(a, units, periods), toMatrix(b, units, periods), { maxLag, permutations: preview ? 0 : 199, seed: 42 });
      if (units.length < 3) {
        base.caveats.push(t("Com uma série só (cidade ou poucas unidades), tendência e sazonalidade comuns entram na correlação; o acaso é estimado deslocando a série no tempo."));
      } else if (units.length < 5) {
        base.warnings.push(t("Só {n} unidades com as duas fontes: poucas séries para comparar defasagens.", { n: units.length }));
      }
      if (periods.length < maxLag + 6) base.warnings.push(t("Série curta ({n} períodos) para defasagens de até {max}.", { n: periods.length, max: maxLag }));
      base.caveats.push(t("Correlação depois de remover o nível de cada unidade e o padrão comum de cada período (sazonalidade e tendência da cidade)."));
      base.caveats.push(t("Só entram unidades com registros das duas fontes no período ({n}).", { n: units.length }));
      if (!preview && s.bestPValue !== null) {
        base.caveats.push(t("O melhor atraso foi escolhido entre {n} defasagens: o valor-p compara com o maior valor do acaso entre todas elas.", { n: s.lags.length }));
      }
      return {
        ...base,
        method: "lead_lag",
        lag: {
          a: title(spec.sources[0].dataset),
          b: title(spec.sources[1].dataset),
          unitLabel: time === "year" ? t("anos") : t("meses"),
          units: s.units,
          periods: s.periods,
          bestLag: s.bestLag,
          bestR: s.bestR,
          bestPValue: preview ? null : s.bestPValue,
          maxHi: preview ? null : s.maxHi,
          lags: s.lags.map((l) => (preview ? { ...l, lo: null, hi: null } : l)),
        },
      };
    }
    case "correlate": {
      const [a, b] = sources;
      const norm =
        spec.normalize !== "none" && unit !== "city"
          ? new Map((await run(`Normalizador (${spec.normalize})`, normalizerSql(unit, spec.normalize))).map((r) => [String(r.unit), Number(r.n)]))
          : null;
      const totals = (rows: UnitPeriodCount[]) => {
        const m = new Map<string, number>();
        for (const r of rows) m.set(r.unit, (m.get(r.unit) ?? 0) + r.n);
        return m;
      };
      const ta = totals(a);
      const tb = totals(b);
      // Sem amostra e com normalizador, entram todas as unidades do normalizador, inclusive as sem
      // registro nas duas fontes: só as unidades com algum registro condicionariam a correlação ao
      // próprio resultado (as zeradas também dizem algo). Na prévia em amostra, o normalizador não
      // passa pelo mesmo sorteio, então fica o conjunto com registro.
      const withZeros = Boolean(norm) && !sample;
      const universe = withZeros ? [...(norm as Map<string, number>).keys()] : [...new Set([...ta.keys(), ...tb.keys()])];
      const units = universe.filter((u) => !norm || (norm.get(u) ?? 0) > 0).sort();
      const x = units.map((u) => (ta.get(u) ?? 0) / (norm?.get(u) ?? 1));
      const y = units.map((u) => (tb.get(u) ?? 0) / (norm?.get(u) ?? 1));
      // Células vizinhas não são independentes: permutação e reamostragem por blocos de células
      // vizinhas (a célula-pai H3 res. 7, cerca de 49 células res. 9). Wards não têm vizinhança
      // publicada no lakehouse, então seguem sem blocos (e a revisão limita o nível).
      const blocks = unit === "h3_9" ? units.map((u) => h3Parent(u, 7) ?? u) : undefined;
      const s = correlate(x, y, { permutations: preview ? 0 : 999, bootstrap: preview ? 0 : 499, seed: 42, blocks });
      if (blocks && !preview) {
        base.caveats.push(
          t("Valor-p por permutação dentro de {n} blocos de células vizinhas (H3 res. 7) e intervalo por reamostragem de blocos: mede a relação entre vizinhas, não o gradiente da cidade.", { n: s.blocks ?? 0 }),
        );
      }
      if (units.length < 10) base.warnings.push(t("Só {n} unidades: correlação muito instável.", { n: units.length }));
      base.caveats.push(
        withZeros
          ? t("Spearman (postos) entre as taxas por {unidade}; entram todas as unidades com normalizador positivo, inclusive as sem registro nas duas fontes.", { unidade: unitWord })
          : norm
          ? t("Spearman (postos) entre as taxas por {unidade}; entram unidades com registro de pelo menos uma das fontes e normalizador positivo.", { unidade: unitWord })
          : t("Spearman (postos) entre as taxas por {unidade}; entram unidades com registro de pelo menos uma das fontes.", { unidade: unitWord }),
      );
      return {
        ...base,
        method: "correlate",
        corr: {
          x: title(spec.sources[0].dataset),
          y: title(spec.sources[1].dataset),
          normalizeLabel: plan.normalizeLabel,
          rho: s.rho,
          interval: preview ? null : s.interval,
          pValue: preview ? null : s.pValue,
          n: s.n,
          blocks: preview ? null : s.blocks,
          points: units.slice(0, 1500).map((u, i) => ({ unit: u, x: round(x[i]), y: round(y[i]) })),
        },
      };
    }
    case "anomalies": {
      const rows = sources[0];
      const series = new Map<string, Map<number, number>>();
      for (const r of rows) {
        const m = series.get(r.unit) ?? new Map<number, number>();
        m.set(r.period, (m.get(r.period) ?? 0) + r.n);
        series.set(r.unit, m);
      }
      const s = anomalies(series, { from: fromIdx, to: toIdx, threshold: 3, limit: preview ? 10 : 20 });
      const top = s.items[0];
      if (s.tested === 0) base.warnings.push(t("Nenhuma série com histórico de 12 meses no período."));
      if (spec.sources.length > 1) base.caveats.push(t("Anomalias calculadas só para {fonte}.", { fonte: title(spec.sources[0].dataset) }));
      base.caveats.push(t("Desvio contra a média dos 12 meses anteriores (desvio mínimo de raiz da média); quedas só contam onde a média é de pelo menos 5."));
      base.caveats.push(
        t("{n} de {total} combinações de {unidade} e mês passaram de 3 desvios; {k} continuam depois da correção para comparações múltiplas (taxa de falsas descobertas de 5%).", {
          n: s.aboveThreshold,
          total: s.tested,
          unidade: unitWord,
          k: s.flagged,
        }),
      );
      return {
        ...base,
        method: "anomalies",
        anom: {
          source: title(spec.sources[0].dataset),
          tested: s.tested,
          flagged: s.flagged,
          aboveThreshold: s.aboveThreshold,
          items: s.items.map((i) => ({ ...i, period: label(i.period) })),
          series: top
            ? {
                unit: top.unit,
                points: Array.from({ length: toIdx - fromIdx + 13 }, (_, k) => fromIdx - 12 + k).map((p) => ({ period: label(p), value: series.get(top.unit)?.get(p) ?? 0 })),
              }
            : null,
        },
      };
    }
    default: {
      const totals = new Map<string, number>();
      for (const r of sources[0]) totals.set(r.unit, (totals.get(r.unit) ?? 0) + r.n);
      const norm =
        spec.normalize !== "none" && unit !== "city"
          ? new Map((await run(`Normalizador (${spec.normalize})`, normalizerSql(unit, spec.normalize))).map((r) => [String(r.unit), Number(r.n)]))
          : null;
      const items = [...totals]
        .map(([u, v]) => ({ unit: u, value: v, rate: norm ? (norm.get(u) ? round(v / (norm.get(u) as number)) : null) : null }))
        .sort((p, q) => (q.rate ?? q.value) - (p.rate ?? p.value))
        .slice(0, 15);
      return { ...base, method: "descriptive", desc: { source: title(spec.sources[0].dataset), normalizeLabel: plan.normalizeLabel, items } };
    }
  }
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
