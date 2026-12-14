"use client";

import { useEffect, useMemo, useState } from "react";

import type { Ficha } from "@/lib/chat/fontes";
import { describeRecorte, type Recorte } from "@/lib/chat/recorte";
import { entryFromTool } from "@/lib/notebook";
import type { QuerySpec } from "@/lib/queries/spec";
import {
  autoTitle,
  defaultSpec,
  editSpec,
  effectiveForm,
  FORM_LABEL,
  formsFor,
  GROUPS,
  MAX_ARTIFACTS,
  MEASURE_OP_LABEL,
  measureChoice,
  NORMALIZE_LABEL,
  specToRun,
  type Artifact,
  type ArtifactColumns,
  type ArtifactForm,
  type MeasureChoice,
  type Normalize,
} from "@/lib/study/artifact";
import type { QueryDataOutput } from "@/lib/tools/query_data";

import { nowStamp } from "@/lib/i18n/format";

import { rangeLabel } from "../format";
import { useI18n } from "../i18n";
import { Caveats } from "../tools/Caveats";
import { ResultView } from "../tools/ResultView";
import { pinEntry, saveArtifacts, setPanel, upsertArtifact, useArtifacts, usePanel } from "./stores";

const columnsCache = new Map<string, Promise<ArtifactColumns | null>>();
function loadColumns(dataset: string, lang: string): Promise<ArtifactColumns | null> {
  const key = `${lang}:${dataset}`;
  let p = columnsCache.get(key);
  if (!p) {
    p = fetch(`/api/fontes?dataset=${encodeURIComponent(dataset)}&lang=${lang}`)
      .then((r) => r.json())
      .then((j: { ok: boolean; colunas?: ArtifactColumns }) => (j.ok ? (j.colunas ?? null) : null));
    p.catch(() => columnsCache.delete(key));
    columnsCache.set(key, p);
  }
  return p;
}

const newId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const select = "rounded border border-border bg-background px-1 py-0.5 text-xs text-foreground disabled:opacity-50";

type Props = { fichas: Ficha[]; selected: string[]; recorte: Recorte; wardName: (w: string) => string | null; onNotice: (t: string) => void };

/** Aba Artefatos: visões do estudo que o usuário monta e ajusta, executadas sem o modelo. */
export function Artifacts({ fichas, selected, recorte, wardName, onNotice }: Props) {
  const artifacts = useArtifacts();
  const { t, lang } = useI18n();
  const { active } = usePanel();
  const [undo, setUndo] = useState<Artifact[] | null>(null);
  const pool = selected.length ? fichas.filter((f) => selected.includes(f.name)) : fichas.filter((f) => f.origin !== "study");
  const [source, setSource] = useState("");
  const chosen = pool.find((f) => f.name === source) ?? pool[0];

  const create = async () => {
    if (!chosen) return;
    if (artifacts.length >= MAX_ARTIFACTS) {
      onNotice(t("O estudo guarda até {n} artefatos: remova um para criar outro.", { n: MAX_ARTIFACTS }));
      return;
    }
    const cols = await loadColumns(chosen.name, lang).catch(() => null);
    const spec = defaultSpec(chosen.name, { located: chosen.strategy !== "none", timed: chosen.tMin !== null });
    const a: Artifact = { id: newId(), title: autoTitle(chosen.title, spec, cols ?? undefined, lang), spec, form: "auto", followRecorte: true, createdAt: nowStamp(lang) };
    if (!upsertArtifact(a)) onNotice(t("O navegador não tem espaço para guardar mais artefatos."));
    setPanel({ active: a.id });
  };
  const remove = (id: string) => {
    setUndo(artifacts);
    saveArtifacts(artifacts.filter((a) => a.id !== id));
    if (active === id) setPanel({ active: null });
  };

  return (
    <div className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted">
          {t("Nova visão de")}
          <select value={chosen?.name ?? ""} onChange={(e) => setSource(e.target.value)} className={`${select} min-w-0 flex-1`} disabled={!pool.length}>
            {pool.map((f) => (
              <option key={f.name} value={f.name}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={create} disabled={!chosen} className="h-7 rounded-md bg-accent px-2.5 text-xs text-white disabled:opacity-50">
          {t("Criar artefato")}
        </button>
      </div>
      {undo && (
        <p role="status" className="flex items-center justify-between rounded-md bg-panel px-3 py-2 text-xs">
          {t("Artefato removido.")}
          <button
            type="button"
            className="font-medium text-accent"
            onClick={() => {
              saveArtifacts(undo);
              setUndo(null);
            }}
          >
            {t("Desfazer")}
          </button>
        </p>
      )}
      {artifacts.length === 0 && (
        <p className="leading-relaxed text-muted">
          {t("Um artefato é uma visão que você ajusta à mão: fonte, medida, agrupamento, normalização e forma. Cada mudança refaz a consulta no servidor, sem passar pelo modelo, e segue o recorte do estudo. Crie um aqui ou use \"Abrir como artefato\" num resultado do chat.")}
        </p>
      )}
      <ol className="space-y-2">
        {artifacts.map((a) => (
          <li key={a.id} className="rounded-lg border border-border">
            {active === a.id ? (
              <ArtifactEditor a={a} fichas={fichas} recorte={recorte} wardName={wardName} onRemove={() => remove(a.id)} onNotice={onNotice} />
            ) : (
              <button type="button" className="w-full px-3 py-2 text-left" onClick={() => setPanel({ active: a.id })}>
                <span className="block font-medium leading-snug">{a.title}</span>
                <span className="block text-xs text-muted">{a.followRecorte ? `${t("segue o recorte")} · ${describeRecorte(recorte.ward || recorte.from || recorte.to ? recorte : null, wardName, lang)}` : t("período e região próprios")}</span>
              </button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function ArtifactEditor({ a, fichas, recorte, wardName, onRemove, onNotice }: { a: Artifact; fichas: Ficha[]; recorte: Recorte; wardName: (w: string) => string | null; onRemove: () => void; onNotice: (t: string) => void }) {
  const { t, lang } = useI18n();
  const ficha = fichas.find((f) => f.name === a.spec.dataset);
  const [cols, setCols] = useState<ArtifactColumns | null>(null);
  const [result, setResult] = useState<{ key: string; output: QueryDataOutput | null; error: string | null } | null>(null);
  const [showSql, setShowSql] = useState(false);
  const axes = cols ?? (ficha ? { located: ficha.strategy !== "none", timed: ficha.tMin !== null } : undefined);
  const spec = useMemo(() => specToRun(a, recorte, axes), [a, recorte, axes?.located, axes?.timed]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = JSON.stringify(spec);
  const busy = result?.key !== key;

  useEffect(() => {
    let live = true;
    loadColumns(a.spec.dataset, lang).then((c) => live && setCols(c), () => live && setCols(null));
    return () => {
      live = false;
    };
  }, [a.spec.dataset, lang]);

  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/query", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spec: { ...spec, purpose: a.title } }),
        signal: ctrl.signal,
      })
        .then((r) => r.json())
        .then((j: { ok: boolean; output?: QueryDataOutput; error?: string }) =>
          setResult({ key, output: j.ok ? (j.output ?? null) : null, error: j.ok ? null : (j.error ?? t("Não foi possível executar.")) }),
        )
        .catch((e: Error) => {
          if (e.name !== "AbortError") setResult({ key, output: null, error: t("Não foi possível executar.") });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (change: Partial<Artifact>, retitle = false) => {
    const next = { ...a, ...change };
    if (retitle && a.title === autoTitle(ficha?.title ?? a.spec.dataset, a.spec, cols ?? undefined)) {
      next.title = autoTitle(fichas.find((f) => f.name === next.spec.dataset)?.title ?? next.spec.dataset, next.spec, cols ?? undefined);
    }
    upsertArtifact(next);
  };
  const setSpec = (s: QuerySpec) => save({ spec: s }, true);
  const group = a.spec.group_by?.[0] ?? "";
  const area = group === "ward" || group === "celula_h3";
  const output = result?.output ?? null;
  const forms = output ? formsFor(output.columns) : (["auto"] as ArtifactForm[]);

  return (
    <div className="space-y-2 p-3">
      <div className="flex items-start gap-2">
        <input
          value={a.title}
          onChange={(e) => save({ title: e.target.value.slice(0, 160) })}
          aria-label={t("Título do artefato")}
          className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 font-medium hover:border-border focus:border-accent focus:outline-none"
        />
        <button type="button" className="shrink-0 text-xs text-muted hover:text-foreground" onClick={() => setPanel({ active: null })}>
          {t("Recolher")}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-muted">
        <label className="col-span-2 flex items-center gap-2">
          {t("Fonte")}
          <select
            className={`${select} min-w-0 flex-1`}
            value={a.spec.dataset}
            onChange={(e) => {
              const f = fichas.find((x) => x.name === e.target.value);
              if (!f) return;
              const s = defaultSpec(f.name, { located: f.strategy !== "none", timed: f.tMin !== null });
              save({ spec: s, title: autoTitle(f.title, s, undefined, lang) });
            }}
          >
            {fichas.map((f) => (
              <option key={f.name} value={f.name}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("Medida")}
          <select className={`${select} min-w-0 flex-1`} value={measureChoice(a.spec.measures[0])} onChange={(e) => setSpec(editSpec(a.spec, { measure: e.target.value as MeasureChoice }, cols ?? undefined))}>
            <option value="count">{t("Registros")}</option>
            <option value="share" disabled={!group}>{t("% do total")}</option>
            {(cols?.numeric ?? []).flatMap((c) =>
              (Object.keys(MEASURE_OP_LABEL) as (keyof typeof MEASURE_OP_LABEL)[]).map((op) => (
                <option key={`${op}:${c.name}`} value={`${op}:${c.name}`}>
                  {t(MEASURE_OP_LABEL[op])} {c.name}
                </option>
              )),
            )}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("Agrupar")}
          <select className={`${select} min-w-0 flex-1`} value={group} onChange={(e) => setSpec(editSpec(a.spec, { group: e.target.value }, cols ?? undefined))}>
            {GROUPS.map((g) => (
              <option key={g.key} value={g.key} disabled={((g.key === "ward" || g.key === "celula_h3") && axes?.located === false) || ((g.key === "mes" || g.key === "ano") && axes?.timed === false)}>
                {t(g.label)}
              </option>
            ))}
            {(cols?.categories ?? []).map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("Normalizar")}
          <select className={`${select} min-w-0 flex-1`} disabled={!area} value={a.spec.normalize ?? ""} onChange={(e) => setSpec(editSpec(a.spec, { normalize: e.target.value as Normalize | "" }, cols ?? undefined))}>
            <option value="">{t("não")}</option>
            {(Object.keys(NORMALIZE_LABEL) as Normalize[]).map((n) => (
              <option key={n} value={n}>
                {t(NORMALIZE_LABEL[n])}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("Forma")}
          <select className={`${select} min-w-0 flex-1`} value={forms.includes(a.form) ? a.form : "auto"} onChange={(e) => save({ form: e.target.value as ArtifactForm })}>
            {forms.map((f) => (
              <option key={f} value={f}>
                {t(FORM_LABEL[f])}
              </option>
            ))}
          </select>
        </label>
        <label className="col-span-2 flex items-center gap-2">
          <input type="checkbox" checked={a.followRecorte} onChange={(e) => save({ followRecorte: e.target.checked })} />
          {t("Seguir o recorte do estudo ({recorte})", { recorte: describeRecorte(recorte.ward || recorte.from || recorte.to ? recorte : null, wardName, lang) })}
        </label>
      </div>

      <div aria-busy={busy} className={busy ? "opacity-60" : ""}>
        {result?.error && result.key === key && <p role="alert" className="text-xs">{result.error}</p>}
        {output ? (
          <>
            <p className="mb-1 text-xs text-muted">
              {output.datasetTitle} · {rangeLabel(lang, output.from, output.to)}
              {busy ? ` · ${t("atualizando...")}` : ""}
            </p>
            <ResultView key={output.sql + a.form} columns={output.columns} rows={output.rows} form={effectiveForm(a.form, output.form, output.columns)} />
            {output.truncated && <p className="mt-1 text-xs text-muted">{t("Mostrando as primeiras {n} linhas.", { n: output.rows.length })}</p>}
            <Caveats items={output.caveats} />
          </>
        ) : (
          !result?.error && <div className="h-40 animate-pulse rounded-md bg-panel" />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-xs">
        <button
          type="button"
          disabled={!output || busy}
          className="h-7 rounded-md border border-border px-2 hover:border-muted disabled:opacity-50"
          onClick={() => {
            if (!output) return;
            const entry = entryFromTool("query_data", { ...output, purpose: a.title }, {
              id: `${a.id}:${Date.now()}`,
              question: t("Artefato: {titulo}", { titulo: a.title }),
              at: nowStamp(lang),
              recorte: describeRecorte({ from: output.from, to: output.to, ward: (output.spec.filters ?? []).find((f) => f.column === "ward" && f.op === "eq")?.value as string | undefined }, wardName, lang),
            });
            if (entry) onNotice(pinEntry(entry) ? t("Retrato do artefato fixado no caderno.") : t("O navegador não tem espaço para guardar mais itens."));
          }}
        >
          {t("Fixar no caderno")}
        </button>
        <button
          type="button"
          className="h-7 rounded-md px-2 text-muted hover:text-foreground"
          onClick={() => {
            const copy = { ...a, id: newId(), title: `${a.title} (${t("cópia")})`.slice(0, 160), createdAt: nowStamp(lang) };
            if (upsertArtifact(copy)) setPanel({ active: copy.id });
          }}
        >
          {t("Duplicar")}
        </button>
        <button type="button" className="h-7 rounded-md px-2 text-muted hover:text-foreground" onClick={() => setShowSql((v) => !v)}>
          {showSql ? t("Ocultar SQL") : t("Ver SQL")}
        </button>
        <button type="button" className="ml-auto h-7 rounded-md px-2 text-muted hover:text-foreground" onClick={onRemove}>
          {t("Remover")}
        </button>
      </div>
      {showSql && output && <pre className="overflow-auto rounded bg-panel p-2 text-[11px]">{output.sql}</pre>}
    </div>
  );
}
