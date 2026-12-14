"use client";

import dynamic from "next/dynamic";
import { useCallback, useMemo, useState } from "react";

import type { ShowOnMapOutput } from "@/lib/tools/show_on_map";

import { formatRate, formatValue, rangeLabel } from "../format";
import { useI18n } from "../i18n";
import { Caveats, ToolCard } from "./Caveats";
import { Drilldown, type DrilldownTarget } from "./Drilldown";
import { quantileBreaks, SEQUENTIAL } from "./MapView";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-80 w-full animate-pulse rounded-md bg-panel" />,
});

export function ShowOnMap({ output }: { output: ShowOnMapOutput }) {
  const { t, lang } = useI18n();
  const [target, setTarget] = useState<DrilldownTarget | null>(null);
  const breaks = useMemo(() => quantileBreaks(output.cells.map((c) => c.value)), [output.cells]);
  const format = useCallback(
    (v: number) => (output.normalize === "none" ? formatValue(lang, v, output.metric) : formatRate(lang, v, output.normalize)),
    [output.metric, output.normalize, lang],
  );
  const onSelect = useCallback(
    (cell: string) => setTarget({ dataset: output.dataset, cell, from: output.from, to: output.to, label: t("célula {celula}", { celula: cell }) }),
    [output.dataset, output.from, output.to, t],
  );

  return (
    <ToolCard
      title={`${output.datasetTitle}: ${output.metric} ${t("por célula H3")}`}
      subtitle={`${rangeLabel(lang, output.from, output.to)}${output.ward ? ` · ward ${output.ward}` : ""}${output.wards?.length ? ` · ${t("wards {lista}", { lista: output.wards.join(", ") })}` : ""} · ${t("{n} células", { n: output.cells.length })}${output.truncated ? ` ${t("(limite)")}` : ""}`}
    >
      {output.cells.length === 0 ? (
        <p className="text-xs text-muted">{t("Sem dados no período.")}</p>
      ) : (
        <>
          {output.wardTotals && (
            <ul className="mb-2 flex flex-wrap gap-1.5 text-xs" aria-label={t("Total por ward")}>
              {output.wardTotals.map((w) => (
                <li key={w.ward} className="rounded border border-border px-2 py-0.5">
                  <span className="text-muted">{t("Ward {ward}", { ward: w.ward })}{w.name ? ` ${w.name}` : ""}:</span>{" "}
                  <span className="font-semibold tabular-nums">{formatValue(lang, w.value, output.metric)}</span>
                </li>
              ))}
            </ul>
          )}
          <MapView cells={output.cells} breaks={breaks} format={format} onSelect={onSelect} />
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
        </>
      )}
      {target && <Drilldown target={target} onClose={() => setTarget(null)} />}
      <Caveats items={output.caveats} />
    </ToolCard>
  );
}
