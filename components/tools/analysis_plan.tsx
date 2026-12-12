"use client";

import { useState } from "react";

import type { StudyResult as Result } from "@/lib/analyst/study";
import type { AnalysisPlanOutput } from "@/lib/tools/analysis_plan";

import { formatValue } from "../format";
import { ToolCard } from "./Caveats";
import { StudyResult } from "./StudyResult";

type Stage = "plano" | "previa" | "completo" | "cancelado";

async function runStudy(body: unknown): Promise<{ result: Result }> {
  const res = await fetch("/api/study", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({ error: "Resposta inválida do servidor." }));
  if (!res.ok || !json.ok) throw new Error(json.error ?? `Falha (HTTP ${res.status}).`);
  return json;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 border-t border-border py-1">
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function AnalysisPlan({ output, onDraft }: { output: AnalysisPlanOutput; onDraft: (text: string) => void }) {
  const [stage, setStage] = useState<Stage>("plano");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Result | null>(null);
  const [full, setFull] = useState<Result | null>(null);
  const c = output.cost;
  const cancelled = stage === "cancelado";

  async function go(mode: "preview" | "full") {
    setBusy(true);
    setError(null);
    try {
      const { result } = await runStudy({
        spec: output.spec,
        mode,
        approved: mode === "full" ? { rowsFull: c.rowsFull, dbSecondsFull: c.dbSecondsFull } : undefined,
      });
      if (mode === "preview") {
        setPreview(result);
        setStage("previa");
      } else {
        setFull(result);
        setStage("completo");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const subtitle = {
    plano: "Aguardando prévia",
    previa: "Prévia pronta: aguardando aprovação",
    completo: "Executado",
    cancelado: "Cancelado",
  }[stage];
  return (
    <ToolCard title="Plano de análise" subtitle={subtitle}>
      <dl className="text-xs">
        <Row label="Pergunta">{output.questionReframed}</Row>
        <Row label="Hipótese">{output.hypothesis}</Row>
        <Row label="Fontes e filtros">
          <ul>
            {output.sources.map((s) => (
              <li key={s.dataset}>
                {s.title} · {s.metric}
                {s.filters.length > 0 && ` · ${s.filters.map((f) => `${f.dimension} = ${f.value}`).join(", ")}`}
              </li>
            ))}
          </ul>
        </Row>
        <Row label="Período">
          {output.period.from} a {output.period.to}
        </Row>
        <Row label="Unidade de análise">{output.unit}</Row>
        <Row label="Método">
          {output.methodLabel}
          {output.window &&
            ` (janela: ${[output.window.distance_m !== undefined && `${output.window.distance_m} m`, output.window.months !== undefined && `${output.window.months} meses`].filter(Boolean).join(", ")})`}
        </Row>
        <Row label="Normalização">{output.normalizeLabel}</Row>
        <Row label="Apresentação">
          {output.presentation.label}
          <ul className="mt-0.5 list-disc pl-4 text-muted">
            {output.presentation.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Row>
        <Row label="Custo estimado">
          {formatValue(c.rowsFull)} linhas na execução completa ({formatValue(c.rowsPreview)} na prévia), cerca de{" "}
          {String(c.dbSecondsFull).replace(".", ",")} s de banco, {c.llmCallsFull ? `até ${c.llmCallsFull} chamadas ao modelo` : "sem chamadas ao modelo"}
          {!c.withinBudget && " · acima do orçamento"}
        </Row>
        <Row label="Prévia">
          {output.sample.strategy}: {output.sample.detail}
        </Row>
        {output.corrections.length > 0 && (
          <Row label="Correções das regras">
            <ul className="list-disc pl-4">
              {output.corrections.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Row>
        )}
        <Row label="Riscos e ressalvas">
          <ul className="list-disc pl-4">
            {output.risks.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Row>
      </dl>
      {preview && <StudyResult result={preview} />}
      {full && <StudyResult result={full} />}
      {error && (
        <p role="alert" className="mt-2 rounded border border-border px-2 py-1 text-xs">
          <span className="mr-1 font-semibold">!</span>
          {error}
        </p>
      )}
      {!cancelled && stage !== "completo" && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          {stage === "plano" ? (
            <button type="button" disabled={busy} onClick={() => go("preview")} className="rounded-md bg-accent px-3 py-1 text-white disabled:opacity-50">
              {busy ? "Gerando prévia..." : "Gerar prévia"}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !c.withinBudget}
              onClick={() => go("full")}
              className="rounded-md bg-accent px-3 py-1 text-white disabled:opacity-50"
            >
              {busy ? "Executando..." : "Executar completo"}
            </button>
          )}
          <button
            type="button"
            onClick={() => onDraft("Ajuste no plano: ")}
            className="rounded-md border border-border px-3 py-1 hover:border-accent"
          >
            Ajustar plano
          </button>
          <button type="button" onClick={() => setStage("cancelado")} className="rounded-md border border-border px-3 py-1">
            Cancelar
          </button>
          <span className="text-muted">
            {stage === "plano"
              ? `A prévia roda numa amostra (${formatValue(c.rowsPreview)} linhas estimadas).`
              : c.withinBudget
                ? `Custo aprovado ao executar: ${formatValue(c.rowsFull)} linhas, cerca de ${String(c.dbSecondsFull).replace(".", ",")} s de banco.`
                : "Acima do orçamento: ajuste o plano."}
          </span>
        </div>
      )}
    </ToolCard>
  );
}
