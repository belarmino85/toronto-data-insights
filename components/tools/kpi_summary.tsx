import type { KpiSummaryOutput } from "@/lib/tools/kpi_summary";

import { formatValue, rangeLabel } from "../format";
import { useI18n } from "../i18n";
import { Caveats, ToolCard } from "./Caveats";

export function KpiSummary({ output }: { output: KpiSummaryOutput }) {
  const { t, lang, locale } = useI18n();
  const change = output.changePct;
  return (
    <ToolCard
      title={`${output.datasetTitle}: ${output.metric}`}
      subtitle={`${rangeLabel(lang, output.from, output.to)}${output.ward ? ` · ward ${output.ward}` : ` · ${t("cidade")}`}`}
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-md bg-panel p-2">
          <p className="text-xs text-muted">{t("Total no período")}</p>
          <p className="text-2xl font-semibold tabular-nums">{formatValue(lang, output.value, output.metric)}</p>
        </div>
        <div className="rounded-md bg-panel p-2">
          <p className="text-xs text-muted">{t("Mesmo período, ano anterior")}</p>
          <p className="text-lg font-semibold tabular-nums">
            {output.previous ? formatValue(lang, output.previous.value, output.metric) : t("sem dados")}
          </p>
          {change !== null && (
            <p className="text-xs tabular-nums">
              {t(change >= 0 ? "Alta de {pct}%" : "Queda de {pct}%", { pct: Math.abs(change).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}
            </p>
          )}
        </div>
        {output.topWard && (
          <div className="rounded-md bg-panel p-2">
            <p className="text-xs text-muted">{t("Ward com maior valor")}</p>
            <p className="text-sm font-semibold">
              {output.topWard.ward} {output.topWard.name}
            </p>
            <p className="text-xs tabular-nums">{formatValue(lang, output.topWard.value, output.metric)} {t("(contagem bruta)")}</p>
          </div>
        )}
      </div>
      <Caveats items={output.caveats} />
    </ToolCard>
  );
}
