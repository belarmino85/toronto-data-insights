"use client";

import { useState } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { CheckStatus, Review } from "@/lib/analyst/review";
import type { StudyResult as Result } from "@/lib/analyst/study";

import { LOCALE, type Lang } from "@/lib/i18n";

import { formatValue as fv, SERIES_VARS } from "../format";
import { useI18n } from "../i18n";
import { usePersona } from "../study/stores";
import { Caveats } from "./Caveats";

const tooltipStyle = { background: "var(--background)", border: "1px solid var(--border)", fontSize: 12 };
const numIn = (lang: Lang) => (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "-" : v.toLocaleString(LOCALE[lang], { maximumFractionDigits: d }));

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border border-border px-2 py-1">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="text-base font-semibold tabular-nums">{value}</div>
      {hint && <div className="text-[11px] text-muted">{hint}</div>}
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  const num = numIn(useI18n().lang);
  return (
    <div className="max-h-64 overflow-auto text-xs">
      <table className="w-full">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              {r.map((c, j) => (
                <td key={j} className={j ? "text-right tabular-nums" : ""}>{typeof c === "number" ? num(c, 3) : c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Body({ r, asTable }: { r: Result; asTable: boolean }) {
  const { t, lang } = useI18n();
  const num = numIn(lang);
  const formatValue = (v: number) => fv(lang, v);
  switch (r.method) {
    case "co_occurrence": {
      const c = r.co;
      return (
        <>
          <div className="mb-2 grid grid-cols-3 gap-2">
            <Stat label={t("Pares observados")} value={formatValue(c.observed)} />
            <Stat label={t("Esperado ao acaso")} value={formatValue(c.expected)} />
            <Stat
              label={t("Razão observado / esperado")}
              value={num(c.lift, 3)}
              hint={c.chanceRange ? t("acaso: {de} a {ate}", { de: num(c.chanceRange[0], 3), ate: num(c.chanceRange[1], 3) }) : undefined}
            />
          </div>
          <p className="mb-1 text-xs text-muted">
            {t("{b} na {janela} de {a}", { b: c.b, janela: c.windowLabel, a: c.a.toLowerCase() })} · {t("{n} de {total} unidades com as duas fontes", { n: c.unitsWithBoth, total: c.unitsWithA })}
          </p>
          {c.coarser && (
            <p className="mb-1 text-xs text-muted">
              {t("Em células maiores (H3 res. {res}): razão {lift}, faixa do acaso até {hi}, valor-p {p}.", {
                res: c.coarser.res,
                lift: num(c.coarser.lift, 3),
                hi: num(c.coarser.chanceRange[1], 3),
                p: num(c.coarser.pValue, 3),
              })}
            </p>
          )}
          {asTable ? (
            <Table head={[t("Período da referência"), t("Observado"), t("Esperado")]} rows={c.byPeriod.map((p) => [p.period, p.observed, p.expected])} />
          ) : (
            <div className="h-52 text-xs">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={c.byPeriod} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke="var(--grid)" vertical={false} />
                  <XAxis dataKey="period" stroke="var(--muted)" tick={{ fontSize: 11 }} />
                  <YAxis stroke="var(--muted)" tick={{ fontSize: 11 }} tickFormatter={(v) => formatValue(v)} width={52} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--grid)" }} formatter={(v) => formatValue(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} itemSorter={null} />
                  <Bar dataKey="observed" name={t("Observado")} fill={SERIES_VARS[0]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="expected" name={t("Esperado ao acaso")} fill={SERIES_VARS[1]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      );
    }
    case "lead_lag": {
      const l = r.lag;
      const data = l.lags.map((x) => ({ ...x, band: x.lo !== null && x.hi !== null ? [x.lo, x.hi] : null }));
      return (
        <>
          <p className="mb-1 text-xs text-muted">
            {t("{a} em t contra {b} em t + defasagem ({unidade})", { a: l.a, b: l.b, unidade: l.unitLabel })} · {t("{n} unidades, {p} períodos", { n: l.units, p: l.periods })} · {t("maior correlação em")}{" "}
            {l.bestLag ?? "-"} ({num(l.bestR)})
            {l.bestPValue != null && <> · {t("valor-p corrigido pelas {n} defasagens: {p}", { n: l.lags.length, p: num(l.bestPValue, 3) })}</>}
          </p>
          {asTable ? (
            <Table head={[t("Defasagem"), t("Correlação"), t("Acaso de"), t("Acaso até")]} rows={l.lags.map((x) => [String(x.lag), x.r ?? "-", x.lo ?? "-", x.hi ?? "-"])} />
          ) : (
            <div className="h-52 text-xs">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="var(--grid)" vertical={false} />
                  <XAxis dataKey="lag" stroke="var(--muted)" tick={{ fontSize: 11 }} />
                  <YAxis stroke="var(--muted)" tick={{ fontSize: 11 }} width={44} />
                  <ReferenceLine y={0} stroke="var(--muted)" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => (Array.isArray(v) ? v.map((x) => num(Number(x))).join(" – ") : num(Number(v), 3))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} itemSorter={null} />
                  <Area dataKey="band" name={t("Faixa do acaso")} fill="var(--grid)" stroke="none" isAnimationActive={false} />
                  <Line dataKey="r" name={t("Correlação")} stroke={SERIES_VARS[0]} strokeWidth={2} dot={{ r: 4 }} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      );
    }
    case "correlate": {
      const c = r.corr;
      return (
        <>
          <div className="mb-2 grid grid-cols-2 gap-2">
            <Stat label="Spearman" value={num(c.rho)} hint={c.interval ? t("intervalo: {de} a {ate}", { de: num(c.interval[0]), ate: num(c.interval[1]) }) : undefined} />
            <Stat label={t("Unidades")} value={formatValue(c.n)} hint={c.normalizeLabel} />
          </div>
          {asTable ? (
            <Table head={[t("Unidade"), c.x, c.y]} rows={c.points.slice(0, 200).map((p) => [p.unit, p.x, p.y])} />
          ) : (
            <div className="h-56 text-xs">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 8, right: 8, left: 0, bottom: 12 }}>
                  <CartesianGrid stroke="var(--grid)" />
                  <XAxis type="number" dataKey="x" name={c.x} stroke="var(--muted)" tick={{ fontSize: 11 }} label={{ value: c.x, position: "insideBottom", offset: -8, fontSize: 11 }} />
                  <YAxis type="number" dataKey="y" name={c.y} stroke="var(--muted)" tick={{ fontSize: 11 }} width={48} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => num(Number(v), 3)} />
                  <Scatter data={c.points} fill={SERIES_VARS[0]} isAnimationActive={false} />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      );
    }
    case "anomalies": {
      const a = r.anom;
      return (
        <>
          <p className="mb-1 text-xs text-muted">
            {a.source}: {t("{n} de {total} combinações acima de 3 desvios e da correção para comparações múltiplas", { n: a.flagged, total: a.tested })}
          </p>
          {a.series && !asTable && (
            <div className="h-44 text-xs">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={a.series.points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="var(--grid)" vertical={false} />
                  <XAxis dataKey="period" stroke="var(--muted)" tick={{ fontSize: 11 }} minTickGap={24} />
                  <YAxis stroke="var(--muted)" tick={{ fontSize: 11 }} width={44} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line dataKey="value" name={t("Unidade {u}", { u: a.series.unit })} stroke={SERIES_VARS[0]} strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <Table
            head={[t("Unidade"), t("Período"), t("Valor"), t("Média 12 meses"), t("Ano anterior"), t("Desvios")]}
            rows={a.items.map((i) => [i.unit, i.period, i.value, i.baseline, i.lastYear ?? "-", i.score])}
          />
        </>
      );
    }
    default: {
      const d = r.desc;
      return <Table head={[t("Unidade"), d.source, d.normalizeLabel]} rows={d.items.map((i) => [i.unit, i.value, i.rate ?? "-"])} />;
    }
  }
}

/** Revisão crítica (PRD 8.5): motivo do nível de confiança e cada verificação feita. */
function ReviewBox({ review }: { review: Review }) {
  const { t } = useI18n();
  const persona = usePersona();
  const status: Record<CheckStatus, string> = { ok: t("atende"), falhou: t("não atende"), limitado: t("limitado"), nao_se_aplica: t("não se aplica") };
  return (
    <details className="mt-1 text-xs" open={persona === "cientista" || undefined}>
      <summary className="cursor-pointer select-none">
        {t("Revisão crítica:")} {review.reasons.join(" ")}
        {review.direction && <> ({review.direction === "positiva" ? t("sentido positivo") : t("sentido negativo")})</>}
      </summary>
      <ul className="mt-1 space-y-0.5 text-muted">
        {review.checks.map((c) => (
          <li key={c.id}>
            <span className="font-semibold text-foreground">{c.label}</span> · {status[c.status]} · {c.detail}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function StudyResult({ result }: { result: Result }) {
  const { t, lang } = useI18n();
  const num = numIn(lang);
  const [asTable, setAsTable] = useState(false);
  const preview = result.mode === "preview";
  const total = result.records.reduce((s, x) => s + x.value, 0);
  return (
    <section className={`mt-2 rounded-md border p-2 ${preview ? "border-dashed border-accent" : "border-border"}`}>
      <header className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold">
          {preview ? t("PRÉVIA — amostra de {n} registros", { n: fv(lang, total) }) : t("Resultado da execução completa")}
          <span className="ml-2 font-normal text-muted">
            {t("nível de confiança: {nivel}", { nivel: t(result.level) })}
            {result.cached ? ` · ${t("do cache")}` : ` · ${num(result.elapsedMs / 1000, 1)} s`}
          </span>
        </span>
        <button type="button" className="text-muted hover:text-foreground" onClick={() => setAsTable((v) => !v)}>
          {asTable ? t("Ver gráfico") : t("Ver tabela")}
        </button>
      </header>
      {result.sample && (
        <p className="mb-1 text-xs text-muted">
          {t("Amostra {estrategia}:", { estrategia: result.sample.strategy.toLowerCase() })} {result.sample.detail}
        </p>
      )}
      {result.warnings.map((w) => (
        <p key={w} className="mb-1 rounded border border-border px-2 py-1 text-xs">
          <span aria-label={t("aviso")} className="mr-1 font-semibold">!</span>
          {w}
        </p>
      ))}
      <Body r={result} asTable={asTable} />
      {result.review && <ReviewBox review={result.review} />}
      <Caveats items={result.caveats} />
      <details className="mt-1 text-xs text-muted">
        <summary className="cursor-pointer select-none">{t("SQL executado ({n})", { n: result.queries.length })}</summary>
        {result.queries.map((q) => (
          <div key={q.label + q.sql} className="mt-1">
            <div>
              {q.label} · {t("{n} linhas", { n: q.rows })} · {q.elapsedMs} ms
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap rounded bg-[var(--grid)] p-1 font-mono text-[11px] text-foreground">{q.sql}</pre>
            <div className="font-mono text-[11px]">{t("parâmetros:")} {JSON.stringify(q.params)}</div>
          </div>
        ))}
        <div className="mt-1">{t("Versão dos dados:")} {result.dataVersion.split("/").pop()}</div>
      </details>
    </section>
  );
}
