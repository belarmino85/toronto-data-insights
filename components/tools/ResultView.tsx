"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { mainMeasure, type Form, type ResultColumn } from "@/lib/presentation";

import type { Lang } from "@/lib/i18n";

import { formatValue as fv, SERIES_VARS } from "../format";
import { useI18n } from "../i18n";
import { quantileBreaks, SEQUENTIAL } from "./MapView";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-80 w-full animate-pulse rounded-md bg-panel" />,
});

type Row = Record<string, unknown>;

const label = (c: ResultColumn) => c.label ?? c.name;
const asNumber = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const cellIn = (lang: Lang) => (c: ResultColumn, v: unknown) => {
  if (v === null || v === undefined) return "";
  if (c.role !== "medida") return String(v);
  const n = Number(v);
  return Number.isFinite(n) ? `${fv(lang, n)}${c.unit === "%" ? "%" : ""}` : String(v);
};

/**
 * Resultado de consulta na forma escolhida por regras (lib/presentation.ts), com troca para
 * tabela por um clique, sem chamada ao modelo. A tabela é a alternativa acessível dos gráficos.
 */
export function ResultView({ columns, rows, form }: { columns: ResultColumn[]; rows: Row[]; form: Form }) {
  const { t } = useI18n();
  const [asTable, setAsTable] = useState(form === "tabela");
  const keys = columns.filter((c) => c.role !== "medida");
  const measures = columns.filter((c) => c.role === "medida");
  const main = mainMeasure(columns) ?? measures[0];

  if (rows.length === 0) return <p className="text-xs text-muted">{t("Nenhum registro com esses critérios.")}</p>;

  return (
    <div>
      {form !== "tabela" && (
        <div className="mb-1 flex justify-end">
          <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => setAsTable((v) => !v)}>
            {asTable ? (form === "numero" ? t("Ver cartões") : form === "mapa" ? t("Ver mapa") : t("Ver gráfico")) : t("Ver tabela")}
          </button>
        </div>
      )}
      {asTable || form === "tabela" ? (
        <Table columns={[...keys, ...measures]} rows={rows} />
      ) : form === "numero" ? (
        <Numbers measures={measures} row={rows[0]} />
      ) : form === "barras" ? (
        <Bars keyCol={keys[0]} measure={main} rows={rows} />
      ) : form === "mapa" ? (
        <AreaMap keyCol={keys[0]} measure={main} rows={rows} />
      ) : (
        <Lines keys={keys} measure={measures[0]} rows={rows} />
      )}
    </div>
  );
}

function Table({ columns, rows }: { columns: ResultColumn[]; rows: Row[] }) {
  const cell = cellIn(useI18n().lang);
  return (
    <div className="max-h-72 overflow-auto text-xs">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.name} scope="col" className={`sticky top-0 bg-background px-1 font-medium ${c.role === "medida" ? "text-right" : "text-left"}`}>
                {label(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              {columns.map((c) => (
                <td key={c.name} className={`px-1 ${c.role === "medida" ? "text-right tabular-nums" : ""}`}>{cell(c, r[c.name])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Numbers({ measures, row }: { measures: ResultColumn[]; row: Row }) {
  const cell = cellIn(useI18n().lang);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {measures.map((m) => (
        <div key={m.name} className="rounded-md border border-border p-2">
          <p className="text-xs text-muted">{label(m)}</p>
          <p className="text-lg font-semibold tabular-nums">
            {cell(m, row[m.name])}
            {m.unit && m.unit !== "%" && <span className="ml-1 text-xs font-normal text-muted">{m.unit}</span>}
          </p>
        </div>
      ))}
    </div>
  );
}

function Bars({ keyCol, measure, rows }: { keyCol: ResultColumn; measure: ResultColumn; rows: Row[] }) {
  const { t, lang } = useI18n();
  const cell = cellIn(lang);
  const values = rows.map((r) => asNumber(r[measure.name]) ?? 0);
  const max = Math.max(...values, 0) || 1;
  return (
    <figure>
      <figcaption className="mb-1 text-xs text-muted">{label(measure)} {t("por {grupo}", { grupo: label(keyCol).toLowerCase() })}</figcaption>
      <ol className="space-y-1">
        {rows.map((r, i) => (
          <li
            key={`${String(r[keyCol.name])}-${i}`}
            className="grid grid-cols-[minmax(0,14rem)_1fr_auto] items-center gap-2 px-1 text-xs"
            title={`${String(r[keyCol.name] ?? t("(vazio)"))}: ${cell(measure, r[measure.name])}`}
          >
            <span className="truncate">{String(r[keyCol.name] ?? t("(vazio)"))}</span>
            <span className="h-3">
              <span className="block h-3 rounded-r" style={{ width: `${Math.max((values[i] / max) * 100, 0.5)}%`, background: "var(--series-1)" }} />
            </span>
            <span className="tabular-nums">{cell(measure, r[measure.name])}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

let wardCells: Promise<Record<string, string[]>> | null = null;
function loadWardCells() {
  wardCells ??= fetch("/api/wards")
    .then((r) => r.json())
    .then((j: { wards?: Record<string, string[]> }) => j.wards ?? {});
  wardCells.catch(() => {
    wardCells = null;
  });
  return wardCells;
}

/** Mapa coroplético: células H3 direto, ou cada ward pintado pelas suas células. */
function AreaMap({ keyCol, measure, rows }: { keyCol: ResultColumn; measure: ResultColumn; rows: Row[] }) {
  const { t, lang } = useI18n();
  const [wards, setWards] = useState<Record<string, string[]> | null>(null);
  const [failed, setFailed] = useState(false);
  const byWard = keyCol.role === "ward";
  useEffect(() => {
    if (byWard) loadWardCells().then(setWards, () => setFailed(true));
  }, [byWard]);
  const cells = useMemo(() => {
    const out: { cell: string; value: number }[] = [];
    for (const r of rows) {
      const value = asNumber(r[measure.name]);
      if (value === null) continue;
      const key = String(r[keyCol.name] ?? "");
      if (!byWard) out.push({ cell: key, value });
      else for (const cell of wards?.[key] ?? []) out.push({ cell, value });
    }
    return out;
  }, [rows, measure, keyCol, byWard, wards]);
  const breaks = useMemo(() => quantileBreaks(rows.map((r) => asNumber(r[measure.name]) ?? 0)), [rows, measure]);
  const format = (v: number) => fv(lang, v);

  if (failed) return <Table columns={[keyCol, measure]} rows={rows} />;
  if (byWard && !wards) return <div className="h-80 w-full animate-pulse rounded-md bg-panel" />;
  return (
    <figure>
      <figcaption className="mb-1 text-xs text-muted">{label(measure)} {t("por {grupo}", { grupo: label(keyCol).toLowerCase() })}</figcaption>
      <MapView cells={cells} breaks={breaks} format={format} onSelect={() => {}} />
      <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-muted" aria-label={t("Legenda")}>
        <span>{t("menos")}</span>
        {[0, ...breaks].map((b, i) => (
          <span key={i} className="flex items-center gap-1">
            <span className="inline-block h-3 w-5 rounded-sm" style={{ background: SEQUENTIAL[i] }} />
            <span className="tabular-nums">{i === 0 ? "" : `≥ ${format(b)}`}</span>
          </span>
        ))}
        <span>{t("mais")}</span>
      </div>
    </figure>
  );
}

function Lines({ keys, measure, rows }: { keys: ResultColumn[]; measure: ResultColumn; rows: Row[] }) {
  const { t, lang } = useI18n();
  const formatValue = (v: number) => fv(lang, v);
  const [x, split] = keys;
  const { data, series } = useMemo(() => {
    if (!split) return { data: rows.map((r) => ({ x: String(r[x.name]), [label(measure)]: asNumber(r[measure.name]) })), series: [label(measure)] };
    // Séries em ordem fixa pelo total (a cor segue a série).
    const totals = new Map<string, number>();
    for (const r of rows) totals.set(String(r[split.name]), (totals.get(String(r[split.name])) ?? 0) + (asNumber(r[measure.name]) ?? 0));
    const order = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
    const byX = new Map<string, Record<string, unknown>>();
    for (const r of rows) {
      const k = String(r[x.name]);
      const point = byX.get(k) ?? { x: k };
      point[String(r[split.name])] = asNumber(r[measure.name]);
      byX.set(k, point);
    }
    return { data: [...byX.values()].sort((a, b) => String(a.x).localeCompare(String(b.x))), series: order };
  }, [rows, x, split, measure]);

  return (
    <div className="h-64 text-xs" role="img" aria-label={`${label(measure)} ${t("por {grupo}", { grupo: label(x).toLowerCase() })}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="x" stroke="var(--muted)" tick={{ fontSize: 11 }} minTickGap={24} />
          <YAxis stroke="var(--muted)" tick={{ fontSize: 11 }} tickFormatter={(v) => formatValue(v)} width={56} />
          <Tooltip
            formatter={(v) => formatValue(Number(v))}
            contentStyle={{ background: "var(--background)", border: "1px solid var(--border)", fontSize: 12 }}
          />
          {series.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {series.map((s, i) => (
            <Line key={s} type="monotone" dataKey={s} stroke={SERIES_VARS[i % SERIES_VARS.length]} strokeWidth={2} dot={data.length < 30} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
