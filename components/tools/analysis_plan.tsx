"use client";

import { useState } from "react";

import type { StudyResult as Result } from "@/lib/analyst/study";
import type { AnalysisPlanOutput } from "@/lib/tools/analysis_plan";

import type { T } from "@/lib/i18n";

import { formatValue } from "../format";
import { useI18n } from "../i18n";
import { ToolCard } from "./Caveats";
import { StudyResult } from "./StudyResult";

type Stage = "plano" | "previa" | "completo" | "cancelado";

// Lista assinada dos testes completos da sessão (lib/analyst/session.ts), guardada na aba.
const SESSION_KEY = "study-session";

function readSession(): string | undefined {
  try {
    return sessionStorage.getItem(SESSION_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

async function runStudy(body: Record<string, unknown>, t: T): Promise<{ result: Result }> {
  const res = await fetch("/api/study", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, session: readSession() }),
  });
  const json = await res.json().catch(() => ({ error: t("Resposta inválida do servidor.") }));
  if (!res.ok || !json.ok) throw new Error(json.error ?? t("Falha (HTTP {status}).", { status: String(res.status) }));
  if (typeof json.session === "string") {
    try {
      sessionStorage.setItem(SESSION_KEY, json.session);
    } catch {
      // sem armazenamento: cada estudo conta sozinho
    }
  }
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
  const { t, lang, locale } = useI18n();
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
      }, t);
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
    plano: t("Aguardando prévia"),
    previa: t("Prévia pronta: aguardando aprovação"),
    completo: t("Executado"),
    cancelado: t("Cancelado"),
  }[stage];
  const secs = c.dbSecondsFull.toLocaleString(locale);
  return (
    <ToolCard title={t("Plano de análise")} subtitle={subtitle}>
      <dl className="text-xs">
        <Row label={t("Pergunta")}>{output.questionReframed}</Row>
        <Row label={t("Hipótese")}>{output.hypothesis}</Row>
        <Row label={t("Fontes e filtros")}>
          <ul>
            {output.sources.map((s) => (
              <li key={s.dataset}>
                {s.title} · {s.metric}
                {s.filters.length > 0 && ` · ${s.filters.map((f) => `${f.dimension} = ${f.value}`).join(", ")}`}
              </li>
            ))}
          </ul>
        </Row>
        <Row label={t("Período")}>
          {t("{de} a {ate}", { de: output.period.from, ate: output.period.to })}
        </Row>
        <Row label={t("Unidade de análise")}>{output.unit}</Row>
        <Row label={t("Método")}>
          {output.methodLabel}
          {output.window &&
            ` (${t("janela:")} ${[output.window.distance_m !== undefined && `${output.window.distance_m} m`, output.window.months !== undefined && t("{n} meses", { n: output.window.months })].filter(Boolean).join(", ")})`}
        </Row>
        <Row label={t("Normalização")}>{output.normalizeLabel}</Row>
        <Row label={t("Apresentação")}>
          {output.presentation.label}
          <ul className="mt-0.5 list-disc pl-4 text-muted">
            {output.presentation.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Row>
        <Row label={t("Custo estimado")}>
          {t("{linhas} linhas na execução completa ({previa} na prévia), cerca de {seg} s de banco", { linhas: formatValue(lang, c.rowsFull), previa: formatValue(lang, c.rowsPreview), seg: secs })},{" "}
          {c.llmCallsFull ? t("até {n} chamadas ao modelo", { n: c.llmCallsFull }) : t("sem chamadas ao modelo")}
          {!c.withinBudget && ` · ${t("acima do orçamento")}`}
        </Row>
        <Row label={t("Prévia")}>
          {output.sample.strategy}: {output.sample.detail}
        </Row>
        {output.corrections.length > 0 && (
          <Row label={t("Correções das regras")}>
            <ul className="list-disc pl-4">
              {output.corrections.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Row>
        )}
        <Row label={t("Riscos e ressalvas")}>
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
              {busy ? t("Gerando prévia...") : t("Gerar prévia")}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !c.withinBudget}
              onClick={() => go("full")}
              className="rounded-md bg-accent px-3 py-1 text-white disabled:opacity-50"
            >
              {busy ? t("Executando...") : t("Executar completo")}
            </button>
          )}
          <button
            type="button"
            onClick={() => onDraft(t("Ajuste no plano: "))}
            className="rounded-md border border-border px-3 py-1 hover:border-accent"
          >
            {t("Ajustar plano")}
          </button>
          <button type="button" onClick={() => setStage("cancelado")} className="rounded-md border border-border px-3 py-1">
            {t("Cancelar")}
          </button>
          <span className="text-muted">
            {stage === "plano"
              ? t("A prévia roda numa amostra ({n} linhas estimadas).", { n: formatValue(lang, c.rowsPreview) })
              : c.withinBudget
                ? t("Custo aprovado ao executar: {n} linhas, cerca de {seg} s de banco.", { n: formatValue(lang, c.rowsFull), seg: secs })
                : t("Acima do orçamento: ajuste o plano.")}
          </span>
        </div>
      )}
    </ToolCard>
  );
}
