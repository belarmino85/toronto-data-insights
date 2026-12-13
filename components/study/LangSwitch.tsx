"use client";

import { useRouter } from "next/navigation";

import { LANG_NAME, LANGS, isLang, langPath } from "@/lib/i18n";

import { useI18n } from "../i18n";

/** Idioma do site: português (padrão), inglês ou francês. Troca de página mantendo recorte e fontes. */
export function LangSwitch() {
  const { lang, t } = useI18n();
  const router = useRouter();
  return (
    <label className="text-xs text-muted">
      <span className="sr-only">{t("Idioma")}</span>
      <select
        value={lang}
        onChange={(e) => {
          const next = e.target.value;
          if (isLang(next) && next !== lang) router.push(`${langPath(next)}${window.location.search}${window.location.hash}`);
        }}
        className="h-8 rounded-md border border-border bg-background px-1 text-xs text-foreground"
        title={t("Idioma")}
      >
        {LANGS.map((l) => (
          <option key={l} value={l} lang={l}>
            {LANG_NAME[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
