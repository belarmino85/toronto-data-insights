"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { DEFAULT_LANG, LOCALE, translator, type Lang, type T } from "@/lib/i18n";

type I18n = { lang: Lang; locale: string; t: T };

const Ctx = createContext<I18n>({ lang: DEFAULT_LANG, locale: LOCALE[DEFAULT_LANG], t: translator(DEFAULT_LANG) });

/** Idioma da página (vem do caminho: /, /en, /fr) para todos os componentes do cliente. */
export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  const value = useMemo(() => ({ lang, locale: LOCALE[lang], t: translator(lang) }), [lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
