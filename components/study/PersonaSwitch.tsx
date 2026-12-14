"use client";

import { useState } from "react";

import { m } from "@/lib/i18n";

import { IconInfo } from "../layout/icons";
import { useI18n } from "../i18n";
import { PERSONAS, setPersona, usePersona, type Persona } from "./stores";

const LABEL: Record<Persona, string> = { simples: m("Simples"), analista: m("Analista"), cientista: m("Cientista") };
const SHORT: Record<Persona, string> = {
  simples: m("Resposta curta e direta."),
  analista: m("Resposta com tratamentos e avisos à vista."),
  cientista: m("Resposta com método, consultas e revisão completa."),
};

/** Comparação dos modos, linha a linha. A autonomia é a mesma nos três: as regras não mudam com o modo. */
const ROWS: { label: string; cells: Record<Persona, string> }[] = [
  {
    label: m("Detalhe da resposta"),
    cells: {
      simples: m("Até 3 frases, um número principal, sem jargão."),
      analista: m("Conclusão com os números que a sustentam, tratamentos e avisos de cobertura."),
      cientista: m("Conclusão e método: filtros, eixo de cruzamento, tratamentos, limitações e o que mudaria o resultado."),
    },
  },
  {
    label: m("Profundidade da análise"),
    cells: {
      simples: m("A mesma consulta dos outros modos; tratamentos e saúde do cruzamento ficam fechados (um clique abre)."),
      analista: m("Tratamentos aplicados e saúde do cruzamento abertos em cada resultado."),
      cientista: m("Também o checklist completo da revisão crítica dos estudos aberto."),
    },
  },
  {
    label: m("Operações à vista"),
    cells: {
      simples: m("Consulta SQL e detalhes fechados; sem seletor de modelo."),
      analista: m("Seletor de modelo; consulta SQL fechada."),
      cientista: m("Consulta SQL aberta em cada resultado."),
    },
  },
  {
    label: m("Autonomia"),
    cells: {
      simples: m("Igual nos três: estudos passam por triagem, plano e prévia e só rodam com a sua aprovação."),
      analista: m("Igual nos três."),
      cientista: m("Igual nos três."),
    },
  },
];

/** Modo de operação: muda o detalhe da resposta e o que aparece aberto, não as regras do estudo. */
export function PersonaSwitch() {
  const { t } = useI18n();
  const persona = usePersona();
  const [info, setInfo] = useState(false);
  return (
    <div>
      <div className="flex items-center gap-1">
        <div role="radiogroup" aria-label={t("Modo de operação")} className="grid flex-1 grid-cols-3 rounded-md border border-border p-0.5">
          {PERSONAS.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={persona === p}
              onClick={() => setPersona(p)}
              className={`h-7 rounded text-xs ${persona === p ? "bg-accent text-white" : "text-muted hover:text-foreground"}`}
            >
              {t(LABEL[p])}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={info}
          aria-label={t("O que muda em cada modo")}
          title={t("O que muda em cada modo")}
          onClick={() => setInfo(!info)}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${info ? "bg-panel text-foreground" : "text-muted hover:text-foreground"}`}
        >
          <IconInfo />
        </button>
      </div>
      <p className="mt-1.5 text-[11px] text-muted">{t(SHORT[persona])}</p>
      {info && (
        <div className="mt-2 space-y-2 rounded-md border border-border bg-panel/60 p-2 text-[11px] leading-relaxed">
          {ROWS.map((r) => (
            <div key={r.label}>
              <p className="font-medium text-foreground">{t(r.label)}</p>
              {r.label === ROWS[3].label ? (
                <p className="text-muted">{t(r.cells.simples)}</p>
              ) : (
                <dl className="grid grid-cols-[4.5rem_1fr] gap-x-2">
                  {PERSONAS.map((p) => (
                    <div key={p} className="contents">
                      <dt className={persona === p ? "text-foreground" : "text-muted"}>{t(LABEL[p])}</dt>
                      <dd className={persona === p ? "text-foreground" : "text-muted"}>{t(r.cells[p])}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
