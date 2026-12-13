"use client";

import { useState } from "react";

import { adjustments } from "@/lib/queries/adjust";
import type { QuerySpec } from "@/lib/queries/spec";
import type { QueryDataOutput } from "@/lib/tools/query_data";

import { rangeLabel } from "../format";
import { useI18n } from "../i18n";
import { usePersona } from "../study/stores";
import { Caveats, ToolCard } from "./Caveats";
import { CrossHealth } from "./CrossHealth";
import { ResultView } from "./ResultView";

export function QueryData({ output: original, onContext }: { output: QueryDataOutput; onContext?: (token: string) => void }) {
  const { t, lang } = useI18n();
  const persona = usePersona();
  const [sqlToggle, setShowSql] = useState<boolean | null>(null);
  const showSql = sqlToggle ?? persona === "cientista";
  const [output, setOutput] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const adjusted = output !== original;

  // Ajuste por clique: a ficha muda e o servidor executa, sem chamar o modelo.
  const run = async (spec: QuerySpec) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spec: { ...spec, purpose: original.purpose } }),
      });
      const json = (await res.json()) as { ok: boolean; output?: QueryDataOutput; error?: string; ctx?: string | null };
      if (json.ok && json.output) {
        setOutput(json.output);
        // O ajuste entra no contexto da conversa: a próxima pergunta parte dele.
        if (typeof json.ctx === "string") onContext?.(json.ctx);
      }
      else setError(json.error ?? t("Não foi possível ajustar."));
    } catch {
      setError(t("Não foi possível ajustar."));
    } finally {
      setBusy(false);
    }
  };
  const cross = output.spec.cross;
  const crossLabel = cross
    ? ` · ${t(cross.mode === "sem" ? "sem correspondência em {fonte}" : "com correspondência em {fonte}", { fonte: output.crossTitle ?? cross.dataset })} (${cross.by === "endereco" ? t("mesmo endereço") : cross.by === "ward" ? t("mesmo ward") : t("mesma célula")}${cross.from || cross.to ? `, ${rangeLabel(lang, cross.from, cross.to)}` : ""})`
    : "";
  return (
    <ToolCard title={adjusted ? `${output.purpose} (${t("ajustado")})` : output.purpose} subtitle={`${output.datasetTitle} · ${rangeLabel(lang, output.from, output.to)}${crossLabel}`}>
      <ResultView key={output.sql + JSON.stringify(output.spec)} columns={output.columns} rows={output.rows} form={output.form} />
      {output.truncated && <p className="mt-1 text-xs text-muted">{t("Mostrando as primeiras {n} linhas.", { n: output.rows.length })}</p>}
      {output.crossHealth && <CrossHealth health={output.crossHealth} />}
      {output.treatments.length > 0 && (
        <details className="mt-2 text-xs text-muted" open={persona !== "simples" || undefined}>
          <summary className="cursor-pointer select-none">{t("Tratamentos aplicados ({n})", { n: output.treatments.length })}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {output.treatments.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1 text-xs" aria-busy={busy}>
        <span className="text-muted">{t("Ajustar:")}</span>
        {adjustments(output.spec, t).map((a) => (
          <button
            key={a.label}
            type="button"
            disabled={busy}
            onClick={() => run(a.spec)}
            className="rounded-md border border-border px-2 py-0.5 hover:border-accent hover:text-accent disabled:opacity-50"
          >
            {a.label}
          </button>
        ))}
        {adjusted && (
          <button type="button" disabled={busy} onClick={() => setOutput(original)} className="px-2 py-0.5 text-muted hover:text-foreground">
            {t("Voltar ao original")}
          </button>
        )}
      </div>
      {error && <p className="mt-1 text-xs text-foreground" role="alert">{error}</p>}
      <Caveats items={output.caveats} />
      <button type="button" className="mt-1 text-xs text-muted hover:text-foreground" onClick={() => setShowSql(!showSql)}>
        {showSql ? t("Ocultar SQL") : t("Ver SQL")}{output.cached ? ` ${t("(resultado em cache)")}` : ""}
      </button>
      {showSql && <pre className="mt-1 overflow-auto rounded bg-panel p-2 text-[11px]">{output.sql}</pre>}
    </ToolCard>
  );
}
