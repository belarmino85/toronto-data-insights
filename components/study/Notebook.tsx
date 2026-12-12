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

/** Caderno do estudo (aba do painel): retratos fixados, com exportação em Markdown (tudo) e CSV (por item). */
export function NotebookContent() {
  const entries = useNotebook();
  const [undo, setUndo] = useState<NotebookEntry[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const remove = (id: string) => {
    setUndo(entries);
    unpinEntry(id);
  };

  return (
    <>
      {entries.length > 0 && (
        <div className="flex justify-end px-4 pt-3">
          <button
            type="button"
            className="h-8 rounded-md border border-border px-2 text-xs hover:border-muted"
            onClick={() => download("caderno-do-estudo.md", toMarkdown(entries, new Date().toLocaleString("pt-BR")), "text/markdown;charset=utf-8")}
          >
            Exportar Markdown
          </button>
        </div>
      )}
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
            Use &quot;Fixar no caderno&quot; abaixo de um resultado ou de um artefato. Cada item guarda a pergunta, a fonte, o recorte, a tabela, as ressalvas e a consulta. O caderno fica neste navegador e exporta em Markdown e CSV.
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
    </>
  );
}
