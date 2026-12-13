"use client";

import { m } from "@/lib/i18n";

import { useI18n } from "../i18n";
import { PERSONAS, setPersona, usePersona, type Persona } from "./stores";

const LABEL: Record<Persona, string> = { simples: m("Simples"), analista: m("Analista"), cientista: m("Cientista") };
const HINT: Record<Persona, string> = {
  simples: m("Resposta curta, detalhes fechados."),
  analista: m("Tratamentos, saúde do cruzamento e seletor de modelo à vista."),
  cientista: m("Também a consulta SQL e o checklist completo da revisão crítica."),
};

/** Perfil de leitura: muda o que aparece aberto, não o que é calculado. */
export function PersonaSwitch() {
  const { t } = useI18n();
  const persona = usePersona();
  return (
    <label className="text-xs text-muted" title={t(HINT[persona])}>
      <span className="sr-only">{t("Perfil de leitura")}</span>
      <select
        value={persona}
        onChange={(e) => setPersona(e.target.value as Persona)}
        className="rounded border border-border bg-background px-1 py-0.5 text-xs"
        aria-label={t("Perfil de leitura")}
      >
        {PERSONAS.map((p) => (
          <option key={p} value={p}>
            {t(LABEL[p])}
          </option>
        ))}
      </select>
    </label>
  );
}
