"use client";

import { useI18n } from "../i18n";
import { setDarkTheme, useDarkTheme } from "./stores";

/** Alterna entre o tema escuro (padrão) e o claro; a escolha fica no navegador. */
export function ThemeToggle() {
  const dark = useDarkTheme();
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={t("Tema escuro")}
      onClick={() => setDarkTheme(!dark)}
      className="flex h-8 items-center gap-2 rounded-md border border-border px-2 text-xs text-foreground hover:border-muted"
    >
      <span aria-hidden="true" className={`relative inline-block h-4 w-7 rounded-full transition-colors ${dark ? "bg-accent" : "bg-border"}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${dark ? "left-3.5" : "left-0.5"}`} />
      </span>
      {dark ? t("Escuro") : t("Claro")}
    </button>
  );
}
