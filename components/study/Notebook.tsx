"use client";

import { useState } from "react";

import { fileName, toCsv, toMarkdown, type NotebookEntry } from "@/lib/notebook";
import { nowStamp } from "@/lib/i18n/format";
import { toReportHtml } from "@/lib/study/relatorio";
import { reproductionFiles } from "@/lib/study/reproducao";
import { zipStore } from "@/lib/study/zip";

import { useI18n } from "../i18n";

import { restoreNotebook, unpinEntry, useNotebook } from "./stores";

function download(name: string, text: string | Uint8Array<ArrayBuffer>, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Estudos completos da sessão, lidos da lista assinada que /api/study devolve (a assinatura só
 * impede adulterar; o conteúdo é legível). Sem lista, nenhum estudo foi feito nesta aba.
 */
function sessionTests(): number {
  try {
    const token = sessionStorage.getItem("study-session");
    if (!token) return 0;
    const json = atob(token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"));
    const tests = (JSON.parse(json) as { tests?: unknown }).tests;
    return Array.isArray(tests) ? tests.length : 0;
  } catch {
    return 0;
  }
}

/** Imprime o relatório num quadro invisível: o diálogo do navegador oferece "Salvar como PDF". */
function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  const cleanup = () => setTimeout(() => frame.remove(), 500);
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) return cleanup();
    w.addEventListener("afterprint", cleanup, { once: true });
    w.focus();
    w.print();
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

/** Caderno do estudo (aba do painel): retratos fixados, com relatório em HTML/PDF e Markdown (tudo) e CSV (por item). */
export function NotebookContent() {
  const { t, lang } = useI18n();
  const entries = useNotebook();
  const [undo, setUndo] = useState<NotebookEntry[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [withSql, setWithSql] = useState(true);
  const report = () => toReportHtml(entries, { title, sql: withSql, exportedAt: nowStamp(lang), lang, sessionTests: sessionTests() });

  const remove = (id: string) => {
    setUndo(entries);
    unpinEntry(id);
  };

  return (
    <>
      {entries.length > 0 && (
        <div className="space-y-2 border-b border-border px-4 py-3">
          <label className="block text-xs text-muted">
            {t("Título do relatório")}
            <input
              type="text"
              value={title}
              maxLength={160}
              placeholder={t("Estudo com dados abertos de Toronto")}
              onChange={(ev) => setTitle(ev.target.value)}
              className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={withSql} onChange={(ev) => setWithSql(ev.target.checked)} />
            {t("Incluir a consulta SQL de cada item")}
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="h-8 rounded-md bg-accent px-3 text-xs font-medium text-white hover:opacity-90" onClick={() => printHtml(report())}>
              {t("Imprimir ou salvar PDF")}
            </button>
            <button
              type="button"
              className="h-8 rounded-md border border-border px-2 text-xs hover:border-muted"
              onClick={() => download(fileName(title || t("relatorio-do-estudo"), "html"), report(), "text/html;charset=utf-8")}
            >
              {t("Baixar HTML")}
            </button>
            <button
              type="button"
              className="h-8 rounded-md border border-border px-2 text-xs hover:border-muted"
              onClick={() => download(`${t("caderno-do-estudo")}.md`, toMarkdown(entries, nowStamp(lang), lang), "text/markdown;charset=utf-8")}
            >
              Markdown
            </button>
          </div>
        </div>
      )}
      <div className="flex-1 space-y-2 overflow-y-auto p-4 text-sm">
        {undo && (
          <p role="status" className="flex items-center justify-between rounded-md bg-panel px-3 py-2 text-xs">
            {t("Item removido.")}
            <button
              type="button"
              className="font-medium text-accent"
              onClick={() => {
                restoreNotebook(undo);
                setUndo(null);
              }}
            >
              {t("Desfazer")}
            </button>
          </p>
        )}
        {entries.length === 0 && (
          <p className="leading-relaxed text-muted">
            {t("Use \"Fixar no caderno\" abaixo de um resultado ou de um artefato. Cada item guarda a pergunta, a fonte, o recorte, a tabela, as ressalvas e a consulta. O caderno fica neste navegador e exporta um relatório em HTML, pronto para imprimir em PDF, além de Markdown e CSV.")}
          </p>
        )}
        <ol className="space-y-2">
          {entries.map((e, i) => (
            <li key={e.id} className="rounded-lg border border-border p-3">
              <button type="button" className="w-full text-left" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
                <span className="block text-xs text-muted">
                  {i + 1}. {e.recorte}
                </span>
                <span className="block font-medium leading-snug">{e.title}</span>
              </button>
              {open === e.id && (
                <div className="mt-2 space-y-1 text-xs text-muted">
                  {e.question && <p>{t("Pergunta:")} {e.question}</p>}
                  <p>{t("Fonte:")} {e.source || t("não informada")}</p>
                  <p>
                    {e.totalRows === 1 ? t("1 linha") : t("{n} linhas", { n: e.totalRows })}
                    {e.caveats.length ? ` · ${e.caveats.length === 1 ? t("1 ressalva") : t("{n} ressalvas", { n: e.caveats.length })}` : ""} · {t("fixado em {data}", { data: e.at })}
                  </p>
                </div>
              )}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="h-7 rounded-md border border-border px-2 text-xs hover:border-muted"
                  onClick={() => download(fileName(e.title, "csv"), toCsv(e), "text/csv;charset=utf-8")}
                >
                  CSV
                </button>
                <button
                  type="button"
                  className="h-7 rounded-md border border-border px-2 text-xs hover:border-muted"
                  title={t("Dados, SQL, parâmetros, ficha e um script que refaz o cálculo no banco da ingestão.")}
                  onClick={() => {
                    const enc = new TextEncoder();
                    const zip = zipStore(reproductionFiles(e, lang).map((f) => ({ name: f.name, data: enc.encode(f.text) })));
                    download(fileName(e.title, "zip"), zip as Uint8Array<ArrayBuffer>, "application/zip");
                  }}
                >
                  {t("Pacote de reprodução")}
                </button>
                <button type="button" className="h-7 rounded-md px-2 text-xs text-muted hover:text-foreground" onClick={() => remove(e.id)}>
                  {t("Remover")}
                </button>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
