"use client";

import { useState } from "react";

import type { QueryDataOutput } from "@/lib/tools/query_data";

import { rangeLabel } from "../format";
import { Caveats, ToolCard } from "./Caveats";
import { ResultView } from "./ResultView";

export function QueryData({ output }: { output: QueryDataOutput }) {
  const [showSql, setShowSql] = useState(false);
  const cross = output.spec.cross;
  const crossLabel = cross
    ? ` · ${cross.mode === "sem" ? "sem" : "com"} correspondência em ${output.crossTitle ?? cross.dataset} (${cross.by === "endereco" ? "mesmo endereço" : cross.by === "ward" ? "mesmo ward" : "mesma célula"}${cross.from || cross.to ? `, ${rangeLabel(cross.from, cross.to)}` : ""})`
    : "";
  return (
    <ToolCard title={output.purpose} subtitle={`${output.datasetTitle} · ${rangeLabel(output.from, output.to)}${crossLabel}`}>
      <ResultView columns={output.columns} rows={output.rows} form={output.form} />
      {output.truncated && <p className="mt-1 text-xs text-muted">Mostrando as primeiras {output.rows.length} linhas.</p>}
      {output.treatments.length > 0 && (
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer select-none">Tratamentos aplicados ({output.treatments.length})</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {output.treatments.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </details>
      )}
      <Caveats items={output.caveats} />
      <button type="button" className="mt-1 text-xs text-muted hover:text-foreground" onClick={() => setShowSql((v) => !v)}>
        {showSql ? "Ocultar SQL" : "Ver SQL"}{output.cached ? " (resultado em cache)" : ""}
      </button>
      {showSql && <pre className="mt-1 overflow-auto rounded bg-panel p-2 text-[11px]">{output.sql}</pre>}
    </ToolCard>
  );
}
