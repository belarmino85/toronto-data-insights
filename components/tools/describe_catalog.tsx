"use client";

import type { DescribeCatalogOutput } from "@/lib/tools/describe_catalog";

import { useI18n } from "../i18n";
import { Caveats, ToolCard } from "./Caveats";

type Column = NonNullable<DescribeCatalogOutput["datasets"][number]["columns"]>[number];

const pct = (v: number | null, locale: string) => (v === null ? "-" : `${(v * 100).toLocaleString(locale, { maximumFractionDigits: 1 })}%`);

function Columns({ columns }: { columns: Column[] }) {
  const { t, locale } = useI18n();
  return (
    <details className="mt-1">
      <summary className="cursor-pointer select-none text-muted">{t("Colunas ({n})", { n: columns.length })}</summary>
      <div className="mt-1 max-h-72 overflow-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="text-left font-medium">{t("Coluna")}</th>
              <th className="text-left font-medium">{t("O que significa")}</th>
              <th className="text-right font-medium">{t("Preenchida")}</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((c) => (
              <tr key={c.name} className="border-t border-border align-top">
                <td className="pr-2 font-mono">{c.name}</td>
                <td className="pr-2">
                  {c.description}
                  {c.unit && <span className="text-muted"> {t("Unidade:")} {c.unit}.</span>}
                  {c.values && (
                    <span className="text-muted">
                      {" "}
                      {Object.entries(c.values)
                        .map(([k, v]) => `${k.length > 40 ? `${k.slice(0, 40)}...` : k} = ${v}`)
                        .join("; ")}
                      .
                    </span>
                  )}
                  {c.caveat && (
                    <span>
                      {" "}
                      <span aria-label={t("atenção")} className="font-semibold">!</span> {c.caveat}
                    </span>
                  )}
                </td>
                <td className="text-right tabular-nums">{pct(c.filled, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function DescribeCatalog({ output }: { output: DescribeCatalogOutput }) {
  const { t, locale } = useI18n();
  const concepts = output.concepts ?? [];
  return (
    <ToolCard title={t("Fontes disponíveis")} subtitle={t("{n} dataset(s)", { n: output.datasets.length })}>
      <div className="space-y-2">
        {output.datasets.map((d) => (
          <article key={d.name} className="rounded-md bg-panel p-2 text-xs">
            <h4 className="text-sm font-medium">
              {d.title}
              {d.role === "reference" && <span className="ml-1 font-normal text-muted">{t("(referência)")}</span>}
            </h4>
            <p className="text-muted">{d.description}</p>
            <p className="mt-1">
              <span className="text-muted">{t("Período:")}</span> {d.period ?? "-"} · <span className="text-muted">{t("Localização:")}</span>{" "}
              {d.location}
              {d.spatialCoverage !== null ? ` (${pct(d.spatialCoverage, locale)})` : ""}
            </p>
            {Object.keys(d.metrics).length > 0 && (
              <p>
                <span className="text-muted">{t("Métricas:")}</span> {Object.keys(d.metrics).join(", ")}
              </p>
            )}
            {Object.entries(d.dimensions).map(([dim, values]) => (
              <p key={dim}>
                <span className="text-muted">{dim}:</span> {values.slice(0, 8).join(", ")}
                {values.length > 8 ? "..." : ""}
              </p>
            ))}
            {d.columns && d.columns.length > 0 && <Columns columns={d.columns} />}
            <Caveats items={d.caveats} />
          </article>
        ))}
        {concepts.length > 0 && (
          <details className="rounded-md bg-panel p-2 text-xs">
            <summary className="cursor-pointer select-none font-medium">{t("Como cruzar com outras fontes ({n})", { n: concepts.length })}</summary>
            <ul className="mt-1 space-y-1.5">
              {concepts.map((c) => (
                <li key={c.name}>
                  <span className="font-medium">{c.title}.</span> {c.howToCross}
                  <ul className="mt-0.5 list-disc pl-4 text-muted">
                    {c.columns.map((col) => (
                      <li key={`${col.dataset}.${col.column}`}>
                        <span className="font-mono">
                          {col.dataset}.{col.column}
                        </span>
                        : {col.format}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </ToolCard>
  );
}
