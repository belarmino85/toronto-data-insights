"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";

import { categoryColorTokens, STATUS_COLORS } from "@/lib/presentation";
import type { ShowPointsOutput } from "@/lib/tools/show_points";

import { formatValue, rangeLabel } from "../format";
import { useI18n } from "../i18n";
import { Caveats, ToolCard } from "./Caveats";

const PointMapView = dynamic(() => import("./PointMapView"), {
  ssr: false,
  loading: () => <div className="h-96 w-full animate-pulse rounded-md bg-panel" />,
});

/** Tokens de cor (lib/presentation.ts) para cores reais: o MapLibre não lê variáveis CSS. */
function resolveColors(categories: string[], scale?: string[]): Record<string, string> {
  const css = getComputedStyle(document.documentElement);
  const tokens = categoryColorTokens(categories, scale);
  const out: Record<string, string> = {};
  for (const [c, t] of Object.entries(tokens)) {
    if (t.startsWith("status-")) out[c] = STATUS_COLORS[t.slice(7) as keyof typeof STATUS_COLORS];
    else if (t === "neutral") out[c] = css.getPropertyValue("--muted").trim() || "#888888";
    else out[c] = css.getPropertyValue(`--${t}`).trim() || "#888888";
  }
  return out;
}

export function ShowPoints({ output }: { output: ShowPointsOutput }) {
  const { t, lang } = useI18n();
  const [asTable, setAsTable] = useState(false);
  // O cartão só aparece no navegador (depois de uma pergunta); no servidor não há cores a resolver.
  const colors = useMemo(
    () => (typeof document === "undefined" ? null : resolveColors(output.categories.map((c) => c.name), output.scale)),
    [output.categories, output.scale],
  );
  const filter = output.filter ? ` · ${output.filter.dimension} = ${output.filter.value}` : "";

  return (
    <ToolCard
      title={`${output.datasetTitle}${output.colorBy ? ` ${t("por {grupo}", { grupo: output.colorBy.replace(/_/g, " ") })}` : ""}`}
      subtitle={`${rangeLabel(lang, output.from, output.to)}${output.ward ? ` · ward ${output.ward}` : ""}${output.wards?.length ? ` · ${t("wards {lista}", { lista: output.wards.join(", ") })}` : ""}${filter} · ${t("{n} de {total} registros no mapa", { n: formatValue(lang, output.points.length), total: formatValue(lang, output.total) })}`}
    >
      {output.points.length === 0 ? (
        <p className="text-xs text-muted">{t("Nenhum registro com localização nesses critérios.")}</p>
      ) : (
        <>
          <div className="mb-1 flex justify-end">
            <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => setAsTable((v) => !v)}>
              {asTable ? t("Ver mapa") : t("Ver tabela")}
            </button>
          </div>
          {asTable ? (
            <table className="w-full text-xs">
              <thead>
                <tr>
                  <th scope="col" className="text-left font-medium">{output.colorBy ?? t("Categoria")}</th>
                  <th scope="col" className="text-right font-medium">{t("Registros")}</th>
                </tr>
              </thead>
              <tbody>
                {output.categories.map((c) => (
                  <tr key={c.name} className="border-t border-border">
                    <td>{c.name}</td>
                    <td className="text-right tabular-nums">{formatValue(lang, c.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            colors && <PointMapView points={output.points} colors={colors} />
          )}
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]" aria-label={t("Legenda")}>
            {output.categories.map((c) => (
              <li key={c.name} className="flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-full border border-white" style={{ background: colors?.[c.name] }} />
                <span>{c.name}</span>
                <span className="tabular-nums text-muted">{formatValue(lang, c.count)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {output.truncated && (
        <p className="mt-1 text-xs text-muted">{t("O mapa mostra os primeiros {n} registros; filtre por período, ward ou categoria para ver todos.", { n: formatValue(lang, output.points.length) })}</p>
      )}
      <Caveats items={output.caveats} />
    </ToolCard>
  );
}
