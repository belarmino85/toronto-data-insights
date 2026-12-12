"use client";

import dynamic from "next/dynamic";
import { useCallback, useMemo, useState } from "react";

import type { ShowOnMapOutput } from "@/lib/tools/show_on_map";

import { formatRate, formatValue, rangeLabel } from "../format";
import { Caveats, ToolCard } from "./Caveats";
import { Drilldown, type DrilldownTarget } from "./Drilldown";
import { quantileBreaks, SEQUENTIAL } from "./MapView";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-80 w-full animate-pulse rounded-md bg-panel" />,
});

export function ShowOnMap({ output }: { output: ShowOnMapOutput }) {
  const [target, setTarget] = useState<DrilldownTarget | null>(null);
  const breaks = useMemo(() => quantileBreaks(output.cells.map((c) => c.value)), [output.cells]);
  const format = useCallback(
    (v: number) => (output.normalize === "none" ? formatValue(v, output.metric) : formatRate(v, output.normalize)),
    [output.metric, output.normalize],
  );
  const onSelect = useCallback(
    (cell: string) => setTarget({ dataset: output.dataset, cell, from: output.from, to: output.to, label: `célula ${cell}` }),
    [output.dataset, output.from, output.to],
  );

  return (
    <ToolCard
      title={`${output.datasetTitle}: ${output.metric} por célula H3`}
      subtitle={`${rangeLabel(output.from, output.to)}${output.ward ? ` · ward ${output.ward}` : ""} · ${output.cells.length} células${output.truncated ? " (limite)" : ""}`}
    >
      {output.cells.length === 0 ? (
        <p className="text-xs text-muted">Sem dados no período.</p>
      ) : (
        <>
          <MapView cells={output.cells} breaks={breaks} format={format} onSelect={onSelect} />
          <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-muted" aria-label="Legenda">
            <span>menos</span>
            {[0, ...breaks].map((b, i) => (
              <span key={i} className="flex items-center gap-1">
                <span className="inline-block h-3 w-5 rounded-sm" style={{ background: SEQUENTIAL[i] }} />
                <span className="tabular-nums">{i === 0 ? "" : `≥ ${format(b)}`}</span>
              </span>
            ))}
            <span>mais</span>
          </div>
        </>
      )}
      {target && <Drilldown target={target} onClose={() => setTarget(null)} />}
      <Caveats items={output.caveats} />
    </ToolCard>
  );
}
