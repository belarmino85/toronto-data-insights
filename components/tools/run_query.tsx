"use client";

import { useState } from "react";

import { choosePresentation, inferRoles } from "@/lib/presentation";
import type { RunQueryOutput } from "@/lib/tools/run_query";

import { useI18n } from "../i18n";
import { ToolCard } from "./Caveats";
import { ResultView } from "./ResultView";

export function RunQuery({ output }: { output: RunQueryOutput }) {
  const { t } = useI18n();
  const [showSql, setShowSql] = useState(false);
  // Resultados gravados antes das regras de apresentação não trazem roles e form.
  const roles = output.roles ?? inferRoles(output.columns, output.rows);
  const form = output.form ?? choosePresentation(roles, output.rows);
  return (
    <ToolCard title={output.purpose} subtitle={`${t("Consulta livre")} · ${t("{n} linha(s)", { n: output.rows.length })} · ${output.elapsedMs} ms`}>
      <ResultView columns={roles} rows={output.rows} form={form} />
      {output.truncated && <p className="mt-1 text-xs text-muted">{t("Resultado cortado nas primeiras 500 linhas.")}</p>}
      <button type="button" className="mt-1 text-xs text-muted hover:text-foreground" onClick={() => setShowSql((v) => !v)}>
        {showSql ? t("Ocultar SQL") : t("Ver SQL")}{output.cached ? ` ${t("(resultado em cache)")}` : ""}
      </button>
      {showSql && <pre className="mt-1 overflow-auto rounded bg-panel p-2 text-[11px]">{output.sql}</pre>}
    </ToolCard>
  );
}
