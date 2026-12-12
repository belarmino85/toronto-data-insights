/**
 * Forma de apresentação escolhida por regras sobre o resultado, não pelo modelo
 * (PRD seção 8.6; estudo de jornada, seção 4.5). Vale para a consulta estruturada e para a
 * consulta livre. A tabela está sempre disponível como alternativa (WCAG 2.2 AA).
 */

export type Role = "categoria" | "tempo" | "ward" | "celula" | "medida";
export type Form = "numero" | "barras" | "linha" | "mapa" | "tabela";
export type ResultColumn = { name: string; label?: string; role: Role; unit?: string };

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
    if (k.role === "ward" && rows.length >= MIN_WARDS_ON_MAP) return "mapa";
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

const isNumber = (v: unknown) => (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));

/** Medida mostrada no mapa e nas barras: a taxa normalizada, se houver; senão a primeira. */
export function mainMeasure(columns: ResultColumn[]): ResultColumn | undefined {
  const measures = columns.filter((c) => c.role === "medida");
  return measures.find((c) => c.unit === "taxa") ?? measures[0];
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
    if (values.length > 0 && values.every(isNumber)) return { name, role: "medida" };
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
