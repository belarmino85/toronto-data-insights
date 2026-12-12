import type { KpiSummaryOutput } from "@/lib/tools/kpi_summary";

import { formatValue, rangeLabel } from "../format";
import { Caveats, ToolCard } from "./Caveats";

export function KpiSummary({ output }: { output: KpiSummaryOutput }) {
  const change = output.changePct;
  return (
    <ToolCard
      title={`${output.datasetTitle}: ${output.metric}`}
      subtitle={`${rangeLabel(output.from, output.to)}${output.ward ? ` · ward ${output.ward}` : " · cidade"}`}
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-md bg-panel p-2">
          <p className="text-xs text-muted">Total no período</p>
          <p className="text-2xl font-semibold tabular-nums">{formatValue(output.value, output.metric)}</p>
        </div>
        <div className="rounded-md bg-panel p-2">
          <p className="text-xs text-muted">Mesmo período, ano anterior</p>
          <p className="text-lg font-semibold tabular-nums">
            {output.previous ? formatValue(output.previous.value, output.metric) : "sem dados"}
          </p>
          {change !== null && (
            <p className="text-xs tabular-nums">
              {change >= 0 ? "Alta" : "Queda"} de {Math.abs(change).toFixed(1).replace(".", ",")}%
            </p>
          )}
        </div>
        {output.topWard && (
          <div className="rounded-md bg-panel p-2">
            <p className="text-xs text-muted">Ward com maior valor</p>
            <p className="text-sm font-semibold">
              {output.topWard.ward} {output.topWard.name}
            </p>
            <p className="text-xs tabular-nums">{formatValue(output.topWard.value, output.metric)} (contagem bruta)</p>
          </div>
        )}
      </div>
      <Caveats items={output.caveats} />
    </ToolCard>
  );
}
