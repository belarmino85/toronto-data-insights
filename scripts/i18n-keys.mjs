// Extrai as chaves do dicionário (texto em português) do código: argumentos literais de
// t("..."), tt("..."), tr(lang, "..."), m("..."), msg("...") e new XError("...") dos erros traduzíveis. Usado pelo teste de
// cobertura (tests/i18n.test.ts) e, com --missing, para listar o que falta em en/fr.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["app", "components", "lib"];
const SKIP = /[\\/]i18n[\\/](en|fr)\.ts$/;
const CALL = /(?<![\w.$])(?:(?:t|tt|m|msg|new (?:Table|Spec|Plan|Study|Catalog|I18n)Error)\(|tr\(\s*[\w."]+\s*,\s*)/g;

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx)$/.test(name) && !SKIP.test(p)) out.push(p);
  }
  return out;
}

/** Primeiro argumento da chamada que começa em `i` (até a vírgula ou o parêntese no nível 0). */
function firstArg(src, i) {
  let depth = 0;
  let j = i;
  let quote = null;
  for (; j < src.length; j++) {
    const c = src[j];
    if (quote) {
      if (c === "\\") j++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) break;
      depth--;
    } else if (c === "," && depth === 0) break;
  }
  return src.slice(i, j);
}

export function extractKeys(root = ".") {
  const keys = new Map();
  for (const r of ROOTS) {
    for (const f of files(join(root, r))) {
      const src = readFileSync(f, "utf8");
      for (const match of src.matchAll(CALL)) {
        const arg = firstArg(src, match.index + match[0].length);
        // só literais entre aspas duplas; tr(lang, "...") já consumiu o idioma no padrão
        for (const lit of arg.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
          const key = JSON.parse(`"${lit[1]}"`);
          if (/[A-Za-zÀ-ú]/.test(key) && !keys.has(key)) keys.set(key, f);
        }
      }
    }
  }
  return keys;
}

export const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(",");

if (process.argv.includes("--missing")) {
  const lang = process.argv[process.argv.indexOf("--missing") + 1] ?? "en";
  const dict = (await import(`../lib/i18n/${lang}.ts`)).default;
  const missing = [...extractKeys().keys()].filter((k) => !(k in dict));
  console.log(JSON.stringify(missing, null, 1));
  console.error(`${missing.length} chaves sem tradução em ${lang}`);
}
