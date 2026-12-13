/**
 * Idiomas do site: português do Brasil (padrão), inglês e francês (línguas oficiais do Canadá).
 *
 * A chave de cada texto é o próprio texto em português: o código continua legível, e os
 * dicionários `en.ts` e `fr.ts` mapeiam português -> tradução. Variáveis entram como {nome}.
 * Textos guardados em constantes e traduzidos só na exibição passam pelo marcador `m()`, para o
 * teste de cobertura (tests/i18n.test.ts) encontrá-los junto com as chamadas `t()`.
 */
import en from "./en.ts";
import fr from "./fr.ts";

export const LANGS = ["pt", "en", "fr"] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = "pt";

/** Locale de formatação (números, datas, moeda) e atributo lang do HTML. */
export const LOCALE: Record<Lang, string> = { pt: "pt-BR", en: "en-CA", fr: "fr-CA" };
export const LANG_NAME: Record<Lang, string> = { pt: "Português", en: "English", fr: "Français" };
/** Nome do idioma como instrução para o modelo de linguagem. */
export const LANG_FOR_MODEL: Record<Lang, string> = { pt: "português do Brasil", en: "inglês (English, Canadá)", fr: "francês (français, Canadá)" };

export const isLang = (v: unknown): v is Lang => typeof v === "string" && (LANGS as readonly string[]).includes(v);

const DICTS: Record<Exclude<Lang, "pt">, Record<string, string>> = { en, fr };

export type Vars = Record<string, string | number>;

/** Marca um texto para tradução sem traduzi-lo agora (constantes exibidas depois com `t()`). */
export function m<T extends string>(s: T): T {
  return s;
}

function fill(s: string, vars?: Vars, lang: Lang = DEFAULT_LANG): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (all, k: string) => {
    const v = vars[k];
    if (v === undefined) return all;
    return typeof v === "number" ? v.toLocaleString(LOCALE[lang]) : v;
  });
}

/** Traduz um texto (chave em português) para o idioma; sem tradução, fica o português. */
export function tr(lang: Lang, key: string, vars?: Vars): string {
  const s = lang === "pt" ? key : (DICTS[lang][key] ?? key);
  return fill(s, vars, lang);
}

export type T = (key: string, vars?: Vars) => string;
export const translator = (lang: Lang): T => (key, vars) => tr(lang, key, vars);

/** Caminho da página no idioma: o português fica na raiz. */
export const langPath = (lang: Lang) => (lang === DEFAULT_LANG ? "/" : `/${lang}`);

/** Idioma de uma requisição às rotas /api: cabeçalho x-lang ou a página de origem (Referer). */
export function langFromHeaders(h: Headers): Lang {
  const x = h.get("x-lang");
  if (isLang(x)) return x;
  try {
    const seg = new URL(h.get("referer") ?? "").pathname.split("/")[1];
    if (isLang(seg)) return seg;
  } catch {
    // sem Referer válido: idioma padrão
  }
  return DEFAULT_LANG;
}

/**
 * Erro com mensagem traduzível: a mensagem em português é a chave do dicionário, `vars` entram na
 * tradução e as listadas em `translate` também são traduzidas (rótulos). `message` fica em
 * português (logs, testes e o modelo); a rota mostra `in(lang)` ao usuário.
 */
export class I18nError extends Error {
  readonly key: string;
  readonly vars?: Vars;
  readonly translate: string[];
  constructor(key: string, vars?: Vars, translate: string[] = []) {
    super(tr("pt", key, vars));
    this.key = key;
    this.vars = vars;
    this.translate = translate;
  }
  in(lang: Lang): string {
    const v = this.vars ? Object.fromEntries(Object.entries(this.vars).map(([k, x]) => [k, this.translate.includes(k) ? tr(lang, String(x)) : x])) : undefined;
    return tr(lang, this.key, v);
  }
}

/** Mensagem de erro para o usuário: traduz um I18nError; outros erros ficam como estão. */
export const errorIn = (error: unknown, lang: Lang): string =>
  error instanceof I18nError ? error.in(lang) : error instanceof Error ? error.message : String(error);
