"use client";

import type { CrossSelectionsOutput } from "@/lib/tools/cross_selections";

import { m } from "@/lib/i18n";

import { useI18n } from "../i18n";
import { usePersona } from "../study/stores";
import { ToolCard } from "./Caveats";

const AXIS: Record<CrossSelectionsOutput["by"], string> = { ward: m("ward"), h3: m("célula H3"), month: m("mês"), centreline: m("trecho de via") };

/** Seleções salvas contadas por um eixo comum; as chaves presentes em todas vêm primeiro, marcadas. */
export function CrossSelections({ output }: { output: CrossSelectionsOutput }) {
  const { t, locale } = useI18n();
  const persona = usePersona();
  const nf = (x: number) => x.toLocaleString(locale);
  const eixo = t(AXIS[output.by]);
  const series = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];
  return (
    <ToolCard
      title={t("Cruzamento de seleções salvas por {eixo}", { eixo })}
      subtitle={t("{n} com registros em todas as seleções, de {total} com registros em alguma", { n: nf(output.common.keys), total: nf(output.keys) })}
    >
      <ul className="mb-3 grid gap-2 sm:grid-cols-2">
        {output.selections.map((s, i) => (
          <li key={s.name} className="rounded-md border border-border p-2 text-xs">
            <p className="flex items-center gap-1.5 font-medium">
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: series[i] }} />
              {s.name}
            </p>
            <p className="text-muted">{s.criteria}</p>
            <p className="mt-1 tabular-nums">
              {t("{n} registros", { n: nf(s.total) })}
              {s.located !== s.total && <span className="text-muted"> · {t("{n} sem {eixo}", { n: nf(s.total - s.located), eixo })}</span>}
              {output.common.keys > 0 && <span className="text-muted"> · {t("{n} nas chaves comuns", { n: nf(output.common.counts[i]) })}</span>}
            </p>
            {s.changed && (
              <p className="mt-1 text-[11px] text-foreground">{t("A base mudou desde que foi salva: eram {antes} registros.", { antes: nf(s.savedTotal) })}</p>
            )}
          </li>
        ))}
      </ul>
      {output.rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th className="py-1 pr-2 font-normal">{eixo}</th>
                {output.selections.map((s) => (
                  <th key={s.name} className="py-1 pr-2 text-right font-normal">
                    {s.name}
                  </th>
                ))}
                <th className="py-1 text-right font-normal">{t("Em todas")}</th>
              </tr>
            </thead>
            <tbody>
              {output.rows.map((r) => (
                <tr key={r.key} className={`border-b border-border/60 ${r.inAll ? "" : "text-muted"}`}>
                  <td className="py-1 pr-2">{r.label}</td>
                  {r.counts.map((c, i) => (
                    <td key={i} className="py-1 pr-2 text-right tabular-nums">
                      {nf(c)}
                    </td>
                  ))}
                  <td className="py-1 text-right">{r.inAll ? t("sim") : t("não")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted">{t("Nenhuma das seleções tem registros com {eixo}.", { eixo })}</p>
      )}
      {output.truncated && <p className="mt-1 text-[11px] text-muted">{t("Mostrando as primeiras {n} chaves.", { n: output.rows.length })}</p>}
      <p className="mt-2 text-[11px] text-muted">{t("Correspondência pelo eixo comum ({eixo}), não pelo registro: fontes diferentes não compartilham identificador.", { eixo })}</p>
      {persona === "cientista" && (
        <details className="mt-2 text-[11px]">
          <summary className="cursor-pointer text-muted">{t("Consultas")}</summary>
          {output.sql.map((q) => (
            <pre key={q} className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-panel p-2 font-mono">
              {q}
            </pre>
          ))}
        </details>
      )}
    </ToolCard>
  );
}
