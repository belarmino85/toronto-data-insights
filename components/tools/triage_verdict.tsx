"use client";

import type { TriageVerdictOutput } from "@/lib/tools/triage_verdict";

import { m } from "@/lib/i18n";

import { useI18n } from "../i18n";
import { ToolCard } from "./Caveats";

const STATUS: Record<string, { mark: string; label: string; cls: string }> = {
  ok: { mark: "✓", label: m("ok"), cls: "text-muted" },
  aviso: { mark: "!", label: m("aviso"), cls: "text-foreground" },
  falha: { mark: "✕", label: m("falha"), cls: "text-foreground font-medium" },
};

const VERDICT_STYLE: Record<string, string> = {
  direto: "border-border",
  estudo: "border-accent",
  reformular: "border-[var(--series-4)]",
  inviavel: "border-[var(--series-8)]",
};

export function TriageVerdict({ output, onAsk }: { output: TriageVerdictOutput; onAsk: (p: string) => void }) {
  const { t } = useI18n();
  const blocked = output.verdict === "reformular" || output.verdict === "inviavel";
  const issues = output.checks.filter((c) => c.status !== "ok");
  return (
    <ToolCard title={t("Triagem: {veredito}", { veredito: t(output.verdictLabel) })} subtitle={t("Nível máximo de confiança: {nivel}", { nivel: t(output.confidenceCeiling) })}>
      <p className={`mb-2 border-l-4 pl-2 text-sm ${VERDICT_STYLE[output.verdict]}`}>{output.summary}</p>
      {output.understood?.length > 0 && (
        <div className="mb-2 text-xs">
          <p className="font-medium">{t("Entendi assim")}</p>
          <ul className="text-muted">
            {output.understood.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        </div>
      )}
      <details open={blocked || issues.length > 0} className="text-xs">
        <summary className="cursor-pointer select-none text-muted">{t("Checklist ({n} critérios)", { n: output.checks.length })}</summary>
        <ul className="mt-1 space-y-0.5">
          {output.checks.map((c) => {
            const s = STATUS[c.status];
            return (
              <li key={c.id} className={`grid grid-cols-[1.25rem_9rem_1fr] gap-1 ${s.cls}`}>
                <span aria-label={t(s.label)}>{s.mark}</span>
                <span>{t(c.label)}</span>
                <span>{c.detail}</span>
              </li>
            );
          })}
        </ul>
      </details>
      {output.requirements.length > 0 && (
        <ul className="mt-2 list-disc pl-4 text-xs text-muted">
          {output.requirements.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {blocked && output.alternatives.length > 0 && (
        <div className="mt-2">
          <p className="mb-1 text-xs text-muted">{t("Perguntas que os dados sustentam:")}</p>
          <div className="flex flex-wrap gap-2">
            {output.alternatives.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => onAsk(a)}
                className="rounded-md border border-border px-3 py-1 text-left text-xs hover:border-accent hover:text-accent"
              >
                {a}
              </button>
            ))}
          </div>
        </div>
      )}
    </ToolCard>
  );
}
