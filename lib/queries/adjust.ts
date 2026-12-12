/**
 * Ajustes de uma consulta estruturada por clique (cartão "Entendi assim" do resultado):
 * cada opção é a mesma ficha com uma mudança só, executada sem chamar o modelo (/api/query).
 * Função pura, usada pelo componente.
 */

import type { QuerySpec } from "./spec.ts";

export type Adjustment = { label: string; spec: QuerySpec };

const MAX = 9;
const YEAR = /^\d{4}$/;

export function adjustments(spec: QuerySpec, currentYear = new Date().getUTCFullYear()): Adjustment[] {
  const out: Adjustment[] = [];
  const add = (label: string, change: Partial<QuerySpec>) => {
    if (out.length < MAX) out.push({ label, spec: { ...spec, ...change } });
  };

  // Período
  if (spec.from && spec.to && YEAR.test(spec.from) && spec.from === spec.to) {
    const y = Number(spec.from);
    add(`Ano anterior (${y - 1})`, { from: String(y - 1), to: String(y - 1) });
    if (y + 1 <= currentYear) add(`Ano seguinte (${y + 1})`, { from: String(y + 1), to: String(y + 1) });
  }
  if (spec.from || spec.to) add("Todo o período", { from: undefined, to: undefined });

  // Agrupamento: troca o primeiro eixo, mantendo o resto da ficha.
  const first = spec.group_by?.[0];
  const hasShare = spec.measures.some((m) => m.op === "share");
  for (const [key, label] of [["ward", "Por ward"], ["mes", "Por mês"], ["ano", "Por ano"]] as const) {
    if (first !== key) add(label, { group_by: [key], normalize: key === "ward" ? spec.normalize : undefined });
  }
  if (first && !hasShare) add("Sem agrupamento", { group_by: [], normalize: undefined });

  // Normalização por área
  if (spec.group_by?.includes("ward") || spec.group_by?.includes("celula_h3")) {
    add(spec.normalize ? "Sem normalizar" : "Por km²", { normalize: spec.normalize ? undefined : "area_km2" });
  }

  // Filtros: tirar um de cada vez
  for (const [i, f] of (spec.filters ?? []).entries()) {
    const value = f.value ?? f.values?.join(", ") ?? "";
    add(`Sem o filtro ${f.column}${value ? ` = ${value}` : ""}`, { filters: spec.filters!.filter((_, j) => j !== i) });
  }

  // Cruzamento: inverter o modo
  if (spec.cross) {
    const sem = spec.cross.mode === "sem";
    add(sem ? "Só os com correspondência" : "Só os sem correspondência", { cross: { ...spec.cross, mode: sem ? "com" : "sem" } });
  }
  return out;
}
