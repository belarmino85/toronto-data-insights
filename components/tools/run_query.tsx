"use client";

import { useState } from "react";

import type { RunQueryOutput } from "@/lib/tools/run_query";

import { ToolCard } from "./Caveats";

export function RunQuery({ output }: { output: RunQueryOutput }) {
  const [showSql, setShowSql] = useState(false);
  return (
    <ToolCard title={output.purpose} subtitle={`Consulta livre · ${output.rows.length} linha(s) · ${output.elapsedMs} ms`}>
      <button type="button" className="mb-1 text-xs text-muted hover:text-foreground" onClick={() => setShowSql((v) => !v)}>
        {showSql ? "Ocultar SQL" : "Ver SQL"}
      </button>
      {showSql && <pre className="mb-2 overflow-auto rounded bg-panel p-2 text-[11px]">{output.sql}</pre>}
      <div className="max-h-72 overflow-auto text-xs">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {output.columns.map((c) => (
                <th key={c} className="sticky top-0 bg-background px-1 text-left font-medium">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {output.rows.map((r, i) => (
              <tr key={i} className="border-t border-border">
                {output.columns.map((c) => (
                  <td key={c} className="px-1 tabular-nums">{r[c] === null ? "" : String(r[c])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {output.truncated && <p className="mt-1 text-xs text-muted">Resultado cortado nas primeiras 500 linhas.</p>}
    </ToolCard>
  );
}
