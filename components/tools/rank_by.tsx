"use client";

import { useState } from "react";

import type { RankByOutput } from "@/lib/tools/rank_by";

import { formatRate, formatValue, rangeLabel } from "../format";
import { useI18n } from "../i18n";
import { Caveats, ToolCard } from "./Caveats";
import { Drilldown, type DrilldownTarget } from "./Drilldown";

export function RankBy({ output }: { output: RankByOutput }) {
  const { t, lang } = useI18n();
  const [target, setTarget] = useState<DrilldownTarget | null>(null);
  const useRate = output.normalize !== "none";
  const values = output.rows.map((r) => (useRate ? (r.rate ?? 0) : r.value));
  const max = Math.max(...values, 0) || 1;
  const byLabel = { ward: "ward", h3_9: t("célula H3"), dimension: output.dimension ?? t("dimensão") }[output.by];
  const filter = output.filter ? ` · ${output.filter.dimension} = ${output.filter.value}` : "";
  const drillable = output.by !== "dimension";

  return (
    <ToolCard
      title={`${output.datasetTitle}: ${output.metric} ${t("por {grupo}", { grupo: byLabel })}`}
      subtitle={`${rangeLabel(lang, output.from, output.to)}${output.ward ? ` · ward ${output.ward}` : ""}${output.wards?.length ? ` · ${t("wards {lista}", { lista: output.wards.join(", ") })}` : ""}${filter}${useRate ? ` · ${t("normalizado")}` : ""}`}
    >
      <ol className="space-y-1">
        {output.rows.map((r, i) => {
          const v = values[i];
          return (
            <li key={r.key}>
              <button
                type="button"
                disabled={!drillable}
                onClick={() =>
                  setTarget({
                    dataset: output.dataset,
                    ...(output.by === "ward" ? { ward: r.key } : { cell: r.key }),
                    from: output.from,
                    to: output.to,
                    label: r.label,
                  })
                }
                className="grid w-full grid-cols-[minmax(0,14rem)_1fr_auto] items-center gap-2 rounded px-1 text-left text-xs hover:bg-panel disabled:hover:bg-transparent"
                title={`${r.label}: ${formatValue(lang, r.value, output.metric)}${useRate ? ` (${formatRate(lang, r.rate, output.normalize)})` : ""}`}
              >
                <span className="truncate">{r.label}</span>
                <span className="h-3">
                  <span
                    className="block h-3 rounded-r"
                    style={{ width: `${Math.max((v / max) * 100, 0.5)}%`, background: "var(--series-1)" }}
                  />
                </span>
                <span className="tabular-nums">
                  {useRate ? formatRate(lang, r.rate, output.normalize) : formatValue(lang, r.value, output.metric)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {output.rows.length === 0 && <p className="text-xs text-muted">{t("Sem dados no período.")}</p>}
      {drillable && output.rows.length > 0 && <p className="mt-1 text-[11px] text-muted">{t("Clique numa linha para ver os registros.")}</p>}
      {target && <Drilldown target={target} onClose={() => setTarget(null)} />}
      <Caveats items={output.caveats} />
    </ToolCard>
  );
}
