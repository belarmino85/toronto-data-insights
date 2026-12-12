"use client";

import { useState } from "react";

import type { AnalysisPlanOutput } from "@/lib/tools/analysis_plan";

import { formatValue } from "../format";
import { ToolCard } from "./Caveats";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 border-t border-border py-1">
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function AnalysisPlan({ output, onDraft }: { output: AnalysisPlanOutput; onDraft: (text: string) => void }) {
  const [cancelled, setCancelled] = useState(false);
  const c = output.cost;
  return (
    <ToolCard title="Plano de análise" subtitle={cancelled ? "Cancelado" : "Aguardando prévia e aprovação"}>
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
          {String(c.dbSecondsFull).replace(".", ",")} s de banco, até {c.llmCallsFull} chamadas ao modelo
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
      {!cancelled && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled
            title="A prévia em amostra entra na próxima versão"
            className="rounded-md bg-accent px-3 py-1 text-white opacity-50"
          >
            Gerar prévia
          </button>
          <button
            type="button"
            onClick={() => onDraft("Ajuste no plano: ")}
            className="rounded-md border border-border px-3 py-1 hover:border-accent"
          >
            Ajustar plano
          </button>
          <button type="button" onClick={() => setCancelled(true)} className="rounded-md border border-border px-3 py-1">
            Cancelar
          </button>
          <span className="text-muted">A prévia e a execução ainda não estão disponíveis.</span>
        </div>
      )}
    </ToolCard>
  );
}
