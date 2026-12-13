"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import type { TrendOverTimeOutput } from "@/lib/tools/trend_over_time";

import { formatPeriod, formatValue, SERIES_VARS } from "../format";
import { useI18n } from "../i18n";
import { Caveats, ToolCard } from "./Caveats";

export function TrendOverTime({ output }: { output: TrendOverTimeOutput }) {
  const { t, lang } = useI18n();
  const [asTable, setAsTable] = useState(false);
  // Ordem das séries fixa pelo total (a cor segue a série, não muda com filtros).
  const series = useMemo(() => {
    const totals = new Map<string, number>();
    for (const p of output.points) totals.set(p.series, (totals.get(p.series) ?? 0) + p.value);
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  }, [output.points]);
  const rows = useMemo(() => {
    const byPeriod = new Map<string, Record<string, number | string>>();
    for (const p of output.points) {
      const row = byPeriod.get(p.period) ?? { period: p.period };
      row[p.series] = p.value;
      byPeriod.set(p.period, row);
    }
    return [...byPeriod.values()];
  }, [output.points]);
  const fmt = (p: string) => formatPeriod(lang, p, output.grain);

  return (
    <ToolCard
      title={`${output.datasetTitle}: ${output.metric} ${output.grain === "year" ? t("por ano") : t("por mês")}`}
      subtitle={`${output.ward ? `ward ${output.ward}` : t("cidade")}${output.splitBy ? ` · ${t("por {grupo}", { grupo: output.splitBy })}` : ""}`}
    >
      <div className="mb-1 flex justify-end">
        <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => setAsTable((v) => !v)}>
          {asTable ? t("Ver gráfico") : t("Ver tabela")}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted">{t("Sem dados no período.")}</p>
      ) : asTable ? (
        <div className="max-h-64 overflow-auto text-xs">
          <table className="w-full">
            <thead>
              <tr>
                <th className="text-left font-medium">{t("Período")}</th>
                {series.map((s) => (
                  <th key={s} className="text-right font-medium">{s}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={String(r.period)} className="border-t border-border">
                  <td>{fmt(String(r.period))}</td>
                  {series.map((s) => (
                    <td key={s} className="text-right tabular-nums">{formatValue(lang, r[s] as number, output.metric)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-64 text-xs">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis dataKey="period" tickFormatter={fmt} stroke="var(--muted)" tick={{ fontSize: 11 }} minTickGap={24} />
              <YAxis stroke="var(--muted)" tick={{ fontSize: 11 }} tickFormatter={(v) => formatValue(lang, v, output.metric)} width={56} />
              <Tooltip
                labelFormatter={(p) => fmt(String(p))}
                formatter={(v) => formatValue(lang, Number(v), output.metric)}
                contentStyle={{ background: "var(--background)", border: "1px solid var(--border)", fontSize: 12 }}
              />
              {series.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
              {series.map((s, i) => (
                <Line
                  key={s}
                  type="monotone"
                  dataKey={s}
                  stroke={SERIES_VARS[i % SERIES_VARS.length]}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <Caveats items={output.caveats} />
    </ToolCard>
  );
}
