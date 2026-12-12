"use client";

import { useState } from "react";

import { fileName, toCsv, toMarkdown, type NotebookEntry } from "@/lib/notebook";

import { restoreNotebook, unpinEntry, useNotebook } from "./stores";

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Caderno do estudo: retratos fixados, com exportação em Markdown (tudo) e CSV (por item). */
export function NotebookPanel({ onClose }: { onClose: () => void }) {
  const entries = useNotebook();
  const [undo, setUndo] = useState<NotebookEntry[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const remove = (id: string) => {
    setUndo(entries);
    unpinEntry(id);
  };

  return (
    <aside
      aria-label="Caderno do estudo"
      className="fixed inset-y-0 right-0 z-30 flex w-full max-w-sm flex-col border-l border-border bg-background shadow-xl lg:static lg:z-auto lg:shadow-none"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">
          Caderno <span className="font-normal text-muted">{entries.length}</span>
        </h2>
        <div className="flex items-center gap-2">
          {entries.length > 0 && (
            <button
              type="button"
              className="h-8 rounded-md border border-border px-2 text-xs hover:border-muted"
              onClick={() => download("caderno-do-estudo.md", toMarkdown(entries, new Date().toLocaleString("pt-BR")), "text/markdown;charset=utf-8")}
            >
              Exportar Markdown
            </button>
          )}
          <button type="button" aria-label="Fechar caderno" className="h-8 w-8 rounded-md border border-border text-muted hover:text-foreground" onClick={onClose}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" className="mx-auto">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-4 text-sm">
        {undo && (
          <p role="status" className="flex items-center justify-between rounded-md bg-panel px-3 py-2 text-xs">
            Item removido.
            <button
              type="button"
              className="font-medium text-accent"
              onClick={() => {
                restoreNotebook(undo);
                setUndo(null);
              }}
            >
              Desfazer
            </button>
          </p>
        )}
        {entries.length === 0 && (
          <p className="leading-relaxed text-muted">
            Use &quot;Fixar no caderno&quot; abaixo de um resultado. Cada item guarda a pergunta, a fonte, o recorte, a tabela, as ressalvas e a consulta. O caderno fica neste navegador e exporta em Markdown e CSV.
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
                  {e.question && <p>Pergunta: {e.question}</p>}
                  <p>Fonte: {e.source || "não informada"}</p>
                  <p>
                    {e.totalRows} {e.totalRows === 1 ? "linha" : "linhas"}
                    {e.caveats.length ? ` · ${e.caveats.length} ${e.caveats.length === 1 ? "ressalva" : "ressalvas"}` : ""} · fixado em {e.at}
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
                <button type="button" className="h-7 rounded-md px-2 text-xs text-muted hover:text-foreground" onClick={() => remove(e.id)}>
                  Remover
                </button>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </aside>
  );
}
