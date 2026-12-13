import { m, tr, type Lang } from "../lib/i18n/index.ts";
import { dateFormat, numberFormat } from "../lib/i18n/format.ts";

export function formatValue(lang: Lang, value: number | null | undefined, metric?: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  if (metric === "declared_value") return numberFormat(lang, { style: "currency", currency: "CAD", notation: "compact", maximumFractionDigits: 1 }).format(value);
  return Math.abs(value) >= 100_000 ? numberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(value) : numberFormat(lang, { maximumFractionDigits: 1 }).format(value);
}

const RATE_UNIT: Record<string, string> = { area_km2: m("por km²"), road_km: m("por km de via"), address_points: m("por endereço") };

export function formatRate(lang: Lang, value: number | null | undefined, normalize: string): string {
  if (value === null || value === undefined) return "-";
  const unit = RATE_UNIT[normalize] ? tr(lang, RATE_UNIT[normalize]) : "";
  // Taxas pequenas (0,018 incêndio por endereço) não podem virar "0": dois algarismos significativos.
  const text = value !== 0 && Math.abs(value) < 1 ? numberFormat(lang, { maximumSignificantDigits: 2 }).format(value) : numberFormat(lang, { maximumFractionDigits: 1 }).format(value);
  return `${text} ${unit}`.trim();
}

export function formatPeriod(lang: Lang, period: string, grain: string): string {
  if (grain === "year") return period.slice(0, 4);
  return dateFormat(lang, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${period.slice(0, 10)}T00:00:00Z`));
}

export function rangeLabel(lang: Lang, from?: string, to?: string): string {
  if (from && to) return tr(lang, "{de} a {ate}", { de: from, ate: to });
  if (from) return tr(lang, "desde {de}", { de: from });
  if (to) return tr(lang, "até {ate}", { ate: to });
  return tr(lang, "todo o período");
}

export const SERIES_VARS = Array.from({ length: 8 }, (_, i) => `var(--series-${i + 1})`);
