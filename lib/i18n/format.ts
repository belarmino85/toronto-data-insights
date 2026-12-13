import { LOCALE, type Lang } from "./index.ts";

const cache = new Map<string, Intl.NumberFormat>();
/** Intl.NumberFormat por idioma e opções, reaproveitado. */
export function numberFormat(lang: Lang, opts: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const k = `${lang}|${JSON.stringify(opts)}`;
  let f = cache.get(k);
  if (!f) cache.set(k, (f = new Intl.NumberFormat(LOCALE[lang], opts)));
  return f;
}

const dcache = new Map<string, Intl.DateTimeFormat>();
export function dateFormat(lang: Lang, opts: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  const k = `${lang}|${JSON.stringify(opts)}`;
  let f = dcache.get(k);
  if (!f) dcache.set(k, (f = new Intl.DateTimeFormat(LOCALE[lang], opts)));
  return f;
}

export const fmtInt = (lang: Lang, n: number) => numberFormat(lang).format(n);
/** Data e hora de agora, para carimbos (caderno, artefatos, relatório). */
export const nowStamp = (lang: Lang) => new Date().toLocaleString(LOCALE[lang]);
