"use client";

import { useState } from "react";

import { choosePresentation, inferRoles } from "@/lib/presentation";
import type { RunQueryOutput } from "@/lib/tools/run_query";

import { ToolCard } from "./Caveats";
import { ResultView } from "./ResultView";

export function RunQuery({ output }: { output: RunQueryOutput }) {
  const [showSql, setShowSql] = useState(false);
  // Resultados gravados antes das regras de apresentação não trazem roles e form.
  const roles = output.roles ?? inferRoles(output.columns, output.rows);
  const form = output.form ?? choosePresentation(roles, output.rows);
  return (
    <ToolCard title={output.purpose} subtitle={`Consulta livre · ${output.rows.length} linha(s) · ${output.elapsedMs} ms`}>
      <ResultView columns={roles} rows={output.rows} form={form} />
      {output.truncated && <p className="mt-1 text-xs text-muted">Resultado cortado nas primeiras 500 linhas.</p>}
      <button type="button" className="mt-1 text-xs text-muted hover:text-foreground" onClick={() => setShowSql((v) => !v)}>
        {showSql ? "Ocultar SQL" : "Ver SQL"}{output.cached ? " (resultado em cache)" : ""}
      </button>
      {showSql && <pre className="mt-1 overflow-auto rounded bg-panel p-2 text-[11px]">{output.sql}</pre>}
    </ToolCard>
  );
}
