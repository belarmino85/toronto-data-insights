const nf = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const small = new Intl.NumberFormat("pt-BR", { maximumSignificantDigits: 2 });
const nfCompact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "CAD", notation: "compact", maximumFractionDigits: 1 });

export function formatValue(value: number | null | undefined, metric?: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  if (metric === "declared_value") return money.format(value);
  return Math.abs(value) >= 100_000 ? nfCompact.format(value) : nf.format(value);
}

export function formatRate(value: number | null | undefined, normalize: string): string {
  if (value === null || value === undefined) return "-";
  const unit = { area_km2: "por km²", road_km: "por km de via", address_points: "por endereço" }[normalize] ?? "";
  // Taxas pequenas (0,018 incêndio por endereço) não podem virar "0": dois algarismos significativos.
  const text = value !== 0 && Math.abs(value) < 1 ? small.format(value) : nf.format(value);
  return `${text} ${unit}`.trim();
}

const monthFmt = new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" });

export function formatPeriod(period: string, grain: string): string {
  if (grain === "year") return period.slice(0, 4);
  return monthFmt.format(new Date(`${period.slice(0, 10)}T00:00:00Z`));
}

export function rangeLabel(from?: string, to?: string): string {
  if (from && to) return `${from} a ${to}`;
  if (from) return `desde ${from}`;
  if (to) return `até ${to}`;
  return "todo o período";
}

export const SERIES_VARS = Array.from({ length: 8 }, (_, i) => `var(--series-${i + 1})`);
