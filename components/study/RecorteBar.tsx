"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { Recorte } from "@/lib/chat/recorte";
import { dateFormat } from "@/lib/i18n/format";

import { useI18n } from "../i18n";

import { recorteFromSearch, setRecorte, useRecorteSearch } from "./stores";

type Ward = { ward: string; name: string };

const FIRST_YEAR = 2016;
const noop = () => () => {};
const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/** Mês AAAA-MM <-> índice a partir de jan/2016. */
const toIndex = (ym: string) => (Number(ym.slice(0, 4)) - FIRST_YEAR) * 12 + Number(ym.slice(5, 7)) - 1;
const fromIndex = (i: number) => `${FIRST_YEAR + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

/** Limites do recorte em meses: "2025" vale jan a dez; datas completas viram o mês delas. */
function bounds(r: Recorte, last: number): [number, number] {
  const lo = r.from ? toIndex(r.from.length === 4 ? `${r.from}-01` : r.from.slice(0, 7)) : 0;
  const hi = r.to ? toIndex(r.to.length === 4 ? `${r.to}-12` : r.to.slice(0, 7)) : last;
  return [Math.max(0, Math.min(lo, last)), Math.max(0, Math.min(hi, last))];
}

/** Intervalo de meses de volta ao recorte: ano inteiro vira "AAAA"; o intervalo todo, sem período. */
function toRecorte(lo: number, hi: number, last: number): Pick<Recorte, "from" | "to"> {
  if (lo === 0 && hi === last) return { from: undefined, to: undefined };
  const a = fromIndex(lo);
  const b = fromIndex(hi);
  if (a.endsWith("-01") && b.endsWith("-12") && a.slice(0, 4) === b.slice(0, 4)) return { from: a.slice(0, 4), to: b.slice(0, 4) };
  return { from: lo === 0 ? undefined : a, to: hi === last ? undefined : b };
}

/**
 * Período com duas pontas, por mês, de jan/2016 ao mês atual. Os valores acompanham o arraste; o
 * recorte (e as consultas que dependem dele) só muda ao soltar.
 */
function PeriodRange({ recorte, month }: { recorte: Recorte; month: string }) {
  const { t, lang } = useI18n();
  const last = toIndex(month);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const [lo, hi] = drag ?? bounds(recorte, last);
  const label = useMemo(() => dateFormat(lang, { month: "short", year: "numeric", timeZone: "UTC" }), [lang]);
  const show = (i: number) => label.format(new Date(`${fromIndex(i)}-01T12:00:00Z`));
  const commit = () => {
    if (!drag) return;
    setRecorte({ ...recorte, ...toRecorte(drag[0], drag[1], last) });
    setDrag(null);
  };
  // Soltar fora do controle também confirma o intervalo.
  useEffect(() => {
    if (!drag) return;
    const up = () => {
      setRecorte({ ...recorte, ...toRecorte(drag[0], drag[1], last) });
      setDrag(null);
    };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, [drag, recorte, last]);
  const pct = (i: number) => (last ? (i / last) * 100 : 0);
  const y = Number(month.slice(0, 4));
  const presets: { label: string; lo: number; hi: number }[] = [
    { label: t("Tudo"), lo: 0, hi: last },
    { label: t("12 meses"), lo: Math.max(0, last - 11), hi: last },
    { label: String(y - 1), lo: toIndex(`${y - 1}-01`), hi: toIndex(`${y - 1}-12`) },
    { label: String(y), lo: toIndex(`${y}-01`), hi: last },
  ];
  const input = "range-dual absolute inset-x-0 top-1/2 h-0 w-full -translate-y-1/2 appearance-none bg-transparent";
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted">{t("Período")}</span>
        <output className="tabular-nums text-foreground" aria-live="polite">
          {lo === 0 && hi === last ? t("Todo o período") : `${show(lo)} – ${show(hi)}`}
        </output>
      </div>
      <div className="relative mt-2 h-5" onKeyUp={commit} onBlur={commit}>
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-border" />
        <div className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-accent" style={{ left: `${pct(lo)}%`, right: `${100 - pct(hi)}%` }} />
        <input
          type="range"
          min={0}
          max={last}
          value={lo}
          aria-label={t("Início do período")}
          aria-valuetext={show(lo)}
          className={input}
          onChange={(e) => setDrag([Math.min(Number(e.target.value), hi), hi])}
        />
        <input
          type="range"
          min={0}
          max={last}
          value={hi}
          aria-label={t("Fim do período")}
          aria-valuetext={show(hi)}
          className={input}
          onChange={(e) => setDrag([lo, Math.max(Number(e.target.value), lo)])}
        />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted">
        <span>{FIRST_YEAR}</span>
        <span>{y}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {presets.map((p) => {
          const on = p.lo === lo && p.hi === hi;
          return (
            <button
              key={p.label}
              type="button"
              aria-pressed={on}
              onClick={() => setRecorte({ ...recorte, ...toRecorte(p.lo, p.hi, last) })}
              className={`h-6 rounded-full border px-2 text-[11px] ${on ? "border-accent bg-accent/15 text-foreground" : "border-border text-muted hover:text-foreground"}`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Recorte do estudo: região e período valem para todas as perguntas seguintes e para Dados e Mapa. */
export function RecorteBar({ wards, onWards }: { wards: Ward[]; onWards: (w: Ward[]) => void }) {
  const { t } = useI18n();
  const search = useRecorteSearch();
  const recorte = useMemo(() => recorteFromSearch(search), [search]);
  // O mês atual só existe no navegador: no servidor o controle de período não aparece.
  const month = useSyncExternalStore(noop, currentMonth, () => null);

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

  const active = Boolean(recorte.ward || recorte.from || recorte.to);

  return (
    <div className="space-y-4" role="group" aria-label={t("Recorte do estudo")}>
      <label className="block text-xs">
        <span className="text-muted">{t("Região")}</span>
        <select
          className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
          value={recorte.ward ?? ""}
          onChange={(e) => setRecorte({ ...recorte, ward: e.target.value || undefined })}
        >
          <option value="">{t("Toda a cidade")}</option>
          {recorte.ward && !wards.some((w) => w.ward === recorte.ward) && <option value={recorte.ward}>Ward {recorte.ward}</option>}
          {wards.map((w) => (
            <option key={w.ward} value={w.ward}>
              Ward {w.ward} {w.name}
            </option>
          ))}
        </select>
      </label>
      {month && <PeriodRange recorte={recorte} month={month} />}
      {active && (
        <button type="button" className="text-xs text-muted underline hover:text-foreground" onClick={() => setRecorte({})}>
          {t("Limpar recorte")}
        </button>
      )}
    </div>
  );
}
