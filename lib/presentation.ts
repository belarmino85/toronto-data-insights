/**
 * Forma de apresentação escolhida por regras sobre o resultado, não pelo modelo
 * (PRD seção 8.6; estudo de jornada, seção 4.5). Vale para a consulta estruturada e para a
 * consulta livre. A tabela está sempre disponível como alternativa (WCAG 2.2 AA).
 */

export type Role = "categoria" | "tempo" | "ward" | "celula" | "medida";
export type Form = "numero" | "barras" | "linha" | "mapa" | "tabela";
/**
 * `normalized`: a medida é uma taxa (dividida por km², km de via ou pontos de endereço). A marca
 * não depende do idioma: o rótulo da unidade ("taxa", "rate", "taux") muda com a página.
 */
export type ResultColumn = { name: string; label?: string; role: Role; unit?: string; normalized?: boolean };

const MAX_BARS = 15;
const MAX_SERIES = 8;
const MAX_NUMBERS = 4;
/** Wards no mapa: com poucos, as barras leem melhor. */
const MIN_WARDS_ON_MAP = 8;

export function choosePresentation(columns: ResultColumn[], rows: Record<string, unknown>[]): Form {
  const keys = columns.filter((c) => c.role !== "medida");
  const measures = columns.filter((c) => c.role === "medida");
  if (rows.length === 0 || measures.length === 0) return "tabela";
  if (keys.length === 0) return rows.length === 1 && measures.length <= MAX_NUMBERS ? "numero" : "tabela";
  if (keys.length === 1) {
    const k = keys[0];
    if (k.role === "tempo") return rows.length >= 3 ? "linha" : "barras";
    if (k.role === "celula") return "mapa";
    // Coroplético de wards só com taxa (PRD 8.6): contagem bruta favorece wards maiores. As
    // células H3 res. 9 têm área quase igual, então a contagem por célula pode ir ao mapa.
    if (k.role === "ward" && rows.length >= MIN_WARDS_ON_MAP && measures.some((c) => c.normalized)) return "mapa";
    return rows.length <= MAX_BARS ? "barras" : "tabela";
  }
  if (keys.length === 2 && keys[0].role === "tempo") {
    const series = new Set(rows.map((r) => String(r[keys[1].name])));
    return series.size <= MAX_SERIES ? "linha" : "tabela";
  }
  return "tabela";
}

const TIME_NAME = /^(period|periodo|mes|month|ano|year|data|date|dia|day|t_start)$|(_month|_year|_mes|_ano|_date|_data)$/i;
const TIME_VALUE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const WARD_NAME = /^(ward|city_ward|ward_no)$/i;
const CELL_NAME = /(^|_)(h3|cell|celula)/i;
/** Nomes de coluna que indicam taxa numa consulta livre (por km², por km de via, densidade). */
const RATE_NAME = /(^|_)(taxa|rate|taux|densidade|density|per_km2?|por_km2?|per_km_via|por_km_via)(_|$)/i;

const isNumber = (v: unknown) => (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));

/** Medida mostrada no mapa e nas barras: a taxa normalizada, se houver; senão a primeira. */
export function mainMeasure(columns: ResultColumn[]): ResultColumn | undefined {
  const measures = columns.filter((c) => c.role === "medida");
  return measures.find((c) => c.normalized) ?? measures[0];
}

/** Papéis das colunas de uma consulta livre, deduzidos dos nomes e dos valores. */
export function inferRoles(columns: string[], rows: Record<string, unknown>[]): ResultColumn[] {
  const sample = rows.slice(0, 50);
  const roles = columns.map((name): ResultColumn => {
    const values = sample.map((r) => r[name]).filter((v) => v !== null && v !== undefined);
    if (WARD_NAME.test(name)) return { name, role: "ward" };
    if (CELL_NAME.test(name)) return { name, role: "celula" };
    if (TIME_NAME.test(name) || (values.length > 0 && values.every((v) => typeof v === "string" && TIME_VALUE.test(v)))) {
      return { name, role: "tempo" };
    }
    if (values.length > 0 && values.every(isNumber)) return RATE_NAME.test(name) ? { name, role: "medida", normalized: true } : { name, role: "medida" };
    return { name, role: "categoria" };
  });
  // Uma tabela só de números com uma coluna de ano (2024, 2025) trata o ano como tempo.
  if (roles.every((r) => r.role === "medida") && roles.length > 1) {
    const year = roles.find((r) => sample.every((row) => /^\d{4}$/.test(String(row[r.name]))));
    if (year) year.role = "tempo";
  }
  // Chaves primeiro: a forma considera a ordem chaves -> medidas.
  return [...roles.filter((r) => r.role !== "medida"), ...roles.filter((r) => r.role === "medida")];
}

/** Paleta de estado (fixa, não muda com o tema): do melhor ao pior. */
export const STATUS_COLORS = { good: "#0aac23", warning: "#fbb315", serious: "#f18a59", critical: "#dc3c3d" } as const;
const STATUS_STEPS: Record<number, (keyof typeof STATUS_COLORS)[]> = {
  2: ["good", "critical"],
  3: ["good", "warning", "critical"],
  4: ["good", "warning", "serious", "critical"],
};
const NEUTRAL = /^(unknown|outros|\(vazio\)|sem informa)/i;

/**
 * Cor de cada categoria, como token: com `scale` (manifesto), os valores da escala recebem a
 * paleta de estado do melhor ao pior e os demais ficam fora dela (série distinta ou neutro);
 * sem escala, cores categóricas em ordem fixa (a cor segue a posição da categoria).
 */
export function categoryColorTokens(categories: string[], scale?: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const steps = scale && STATUS_STEPS[scale.length];
  let series = 0;
  for (const c of categories) {
    if (NEUTRAL.test(c)) out[c] = "neutral";
    else if (steps && scale!.includes(c)) out[c] = `status-${steps[scale!.indexOf(c)]}`;
    else if (steps) out[c] = `series-${7 - series++}`; // fora da escala: roxo, depois verde-escuro
    else out[c] = `series-${++series}`;
  }
  return out;
}
