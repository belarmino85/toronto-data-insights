"use client";

import { useState } from "react";

import { MAX_FONTES, type FonteSugerida } from "@/lib/chat/fontes";

import { useI18n } from "../i18n";

/**
 * Cartão de fontes sugeridas: a pergunta parece usar fontes fora do estudo. O usuário confirma
 * quais entram (o mesmo ritual de aprovação do Analista) ou pergunta só com as fontes atuais.
 */
export function FontesSugeridas({
  question,
  sugestoes,
  selected,
  onConfirm,
  onSkip,
  onCancel,
}: {
  question: string;
  sugestoes: FonteSugerida[];
  selected: string[];
  onConfirm: (add: string[]) => void;
  onSkip: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const room = MAX_FONTES - selected.length;
  const [checked, setChecked] = useState<string[]>(() => sugestoes.slice(0, Math.max(room, 0)).map((s) => s.name));
  const toggle = (name: string) => setChecked((c) => (c.includes(name) ? c.filter((n) => n !== name) : [...c, name]));

  return (
    <section aria-label={t("Fontes sugeridas")} className="my-2 rounded-lg border border-accent/50 bg-panel p-3 text-sm">
      <p className="font-medium">{t("Esta pergunta parece usar fontes que não estão no estudo")}</p>
      <p className="mt-0.5 truncate text-xs text-muted">&quot;{question}&quot;</p>
      <ul className="mt-2 space-y-1">
        {sugestoes.map((s) => {
          const on = checked.includes(s.name);
          const blocked = !on && checked.length >= room;
          return (
            <li key={s.name}>
              <label className={`flex items-start gap-2 ${blocked ? "opacity-50" : ""}`}>
                <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={on} disabled={blocked} onChange={() => toggle(s.name)} />
                <span>
                  {s.title}
                  <span className="block text-xs text-muted">{t("a pergunta fala em \"{termo}\"", { termo: s.hit })}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {room < sugestoes.length && (
        <p className="mt-2 text-xs text-muted">
          {room > 0 ? t("O estudo tem {n} de {max} fontes: cabe mais {livre}.", { n: selected.length, max: MAX_FONTES, livre: room }) : t("O estudo tem {n} de {max} fontes: tire uma na barra lateral para trocar.", { n: selected.length, max: MAX_FONTES })}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={checked.length === 0}
          className="rounded-md bg-accent px-3 py-1.5 text-xs text-white disabled:opacity-50"
          onClick={() => onConfirm(checked)}
        >
          {t("Adicionar e perguntar")}
        </button>
        <button type="button" className="rounded-md border border-border px-3 py-1.5 text-xs hover:border-muted" onClick={onSkip}>
          {t("Perguntar só com as fontes atuais")}
        </button>
        <button type="button" className="px-2 py-1.5 text-xs text-muted underline hover:text-foreground" onClick={onCancel}>
          {t("Cancelar")}
        </button>
      </div>
    </section>
  );
}
