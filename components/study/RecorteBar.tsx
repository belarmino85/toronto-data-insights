"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";

import type { Recorte } from "@/lib/chat/recorte";
import type { T } from "@/lib/i18n";

import { useI18n } from "../i18n";

import { recorteFromSearch, setRecorte, useRecorteSearch } from "./stores";

type Ward = { ward: string; name: string };
type Option = { value: string; label: string; from?: string; to?: string };

const FIRST_YEAR = 2016;
const noop = () => () => {};
const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/** Opções de período: todo, últimos 12 meses e cada ano, do atual para trás. */
function periodOptions(month: string | null, t: T): Option[] {
  if (!month) return [{ value: "", label: t("Todo o período") }];
  const now = new Date(`${month}-01T12:00:00`);
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const start = new Date(y, now.getMonth() - 11, 1);
  const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const opts: Option[] = [
    { value: "", label: t("Todo o período") },
    { value: "12m", label: t("Últimos 12 meses"), from: ym(start), to: `${y}-${String(m).padStart(2, "0")}` },
  ];
  for (let year = y; year >= FIRST_YEAR; year--) opts.push({ value: String(year), label: String(year), from: String(year), to: String(year) });
  return opts;
}

/** Recorte do estudo no topo: região e período valem para todas as perguntas seguintes. */
export function RecorteBar({ wards, onWards }: { wards: Ward[]; onWards: (w: Ward[]) => void }) {
  const { t } = useI18n();
  const search = useRecorteSearch();
  const recorte = useMemo(() => recorteFromSearch(search), [search]);
  // O mês atual só existe no navegador: no servidor a lista sai curta e completa na hidratação.
  const month = useSyncExternalStore(noop, currentMonth, () => null);
  const periods = useMemo(() => periodOptions(month, t), [month, t]);

  useEffect(() => {
    if (wards.length) return;
    let alive = true;
    fetch("/api/wards?lista=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { lista?: Ward[] } | null) => {
        if (alive && j?.lista) onWards([...j.lista].sort((a, b) => Number(a.ward) - Number(b.ward) || a.ward.localeCompare(b.ward)));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [wards.length, onWards]);

  const current = periods.find((p) => (p.from ?? "") === (recorte.from ?? "") && (p.to ?? "") === (recorte.to ?? ""));
  const custom: Option | null = current ? null : { value: "custom", label: t("{de} a {ate}", { de: recorte.from ?? t("início"), ate: recorte.to ?? t("hoje") }), from: recorte.from, to: recorte.to };
  const update = (patch: Partial<Recorte>) => setRecorte({ ...recorte, ...patch });
  const active = Boolean(recorte.ward || recorte.from || recorte.to);
  const select = "h-8 max-w-48 rounded-md border border-border bg-background px-2 text-xs text-foreground";

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("Recorte do estudo")}>
      <label className="flex items-center gap-1.5 text-xs text-muted">
        {t("Região")}
        <select className={select} value={recorte.ward ?? ""} onChange={(e) => update({ ward: e.target.value || undefined })}>
          <option value="">{t("Toda a cidade")}</option>
          {recorte.ward && !wards.some((w) => w.ward === recorte.ward) && <option value={recorte.ward}>Ward {recorte.ward}</option>}
          {wards.map((w) => (
            <option key={w.ward} value={w.ward}>
              Ward {w.ward} {w.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5 text-xs text-muted">
        {t("Período")}
        <select
          className={select}
          value={current?.value ?? "custom"}
          onChange={(e) => {
            const p = periods.find((o) => o.value === e.target.value);
            if (p) update({ from: p.from, to: p.to });
          }}
        >
          {custom && <option value="custom">{custom.label}</option>}
          {periods.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {active && (
        <button type="button" className="h-8 rounded-md px-2 text-xs text-muted underline hover:text-foreground" onClick={() => setRecorte({})}>
          {t("Limpar recorte")}
        </button>
      )}
    </div>
  );
}
