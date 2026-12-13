"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { crossAxes, MAX_FONTES, type Ficha, type FichaConcept } from "@/lib/chat/fontes";

import type { T } from "@/lib/i18n";

import { useI18n } from "../i18n";
import { CatalogoDialog } from "./Catalogo";
import { setFontes } from "./stores";

function period(f: Ficha, t: T): string {
  if (!f.tMin) return t("sem data");
  const cut = f.granularity === "year" ? 4 : 7;
  return t("{de} a {ate}", { de: f.tMin.slice(0, cut), ate: (f.tMax ?? "").slice(0, cut) || t("hoje") });
}

function location(f: Ficha, t: T): string {
  if (f.strategy === "none") return t("sem localização");
  return f.spatialCoverage === null ? t("com localização") : t("{pct}% com localização", { pct: Math.round(f.spatialCoverage * 1000) / 10 });
}

/** Fecha um painel flutuante com Escape ou clique fora. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, close]);
  return ref;
}

/** Ficha da fonte: o que ela cobre, o que declara de limitação e com quais fontes do estudo cruza. */
export function FichaCard({ f, others, concepts }: { f: Ficha; others: Ficha[]; concepts: FichaConcept[] }) {
  const { t, locale } = useI18n();
  return (
    <div className="space-y-2 text-xs leading-relaxed">
      <p className="text-foreground">{f.description}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted">
        <dt>{t("Período")}</dt>
        <dd className="text-foreground">{period(f, t)}</dd>
        <dt>{t("Registros")}</dt>
        <dd className="text-foreground">{f.rowCount.toLocaleString(locale)}</dd>
        <dt>{t("Localização")}</dt>
        <dd className="text-foreground">{location(f, t)}</dd>
        <dt>{t("Atualização")}</dt>
        <dd className="text-foreground">{f.refresh ?? t("não informada")}</dd>
        <dt>{t("Métricas")}</dt>
        <dd className="text-foreground">{f.metrics.join(", ") || t("nenhuma pronta")}</dd>
      </dl>
      {others.length > 0 && (
        <div>
          <p className="font-medium text-foreground">{t("Cruza com as outras fontes do estudo")}</p>
          <ul className="mt-1 space-y-0.5 text-muted">
            {others.map((o) => {
              const axes = crossAxes(f, o, concepts, (k) => t(k));
              return (
                <li key={o.name}>
                  {o.title}: <span className="text-foreground">{axes.length ? t("por {eixos}", { eixos: axes.join(", ") }) : t("não cruza (sem eixo comum)")}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {f.notes.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted">{t("Limitações declaradas ({n})", { n: f.notes.length })}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
            {f.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const fold = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Lista para escolher uma fonte: busca pelo título e grupos curadas / camada Study. */
function FontePicker({ available, onPick }: { available: Ficha[]; onPick: (name: string) => void }) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState("");
  const terms = fold(q).split(/\s+/).filter(Boolean);
  const hits = available.filter((f) => terms.every((w) => fold(`${f.title} ${f.name}`).includes(w)));
  const groups = [
    { label: t("Curadas: dicionário revisado e testes de dados"), items: hits.filter((f) => f.origin !== "study") },
    { label: t("Camada Study do lakehouse: eixos automáticos, carregadas ao escolher"), items: hits.filter((f) => f.origin === "study") },
  ].filter((g) => g.items.length > 0);
  return (
    <div>
      {available.length > 8 && (
        <input
          type="search"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("Buscar entre {n} fontes", { n: available.length })}
          aria-label={t("Buscar fonte")}
          className="mb-2 h-8 w-full rounded-md border border-border bg-panel px-2 text-sm outline-none focus:border-accent"
        />
      )}
      <div className="max-h-80 overflow-y-auto pr-1">
        {groups.length === 0 && <p className="px-2 py-1.5 text-xs text-muted">{t("Nenhuma fonte com esse nome.")}</p>}
        {groups.map((g) => (
          <section key={g.label} className="mb-2 last:mb-0">
            <h4 className="px-2 pb-1 text-[11px] uppercase tracking-wide text-muted">{g.label}</h4>
            <ul className="space-y-0.5">
              {g.items.map((f) => (
                <li key={f.name}>
                  <button type="button" className="w-full rounded-md px-2 py-1.5 text-left hover:bg-panel" onClick={() => onPick(f.name)}>
                    <span className="block text-sm">{f.title}</span>
                    <span className="block text-xs text-muted">
                      {period(f, t)} · {t("{n} registros", { n: f.rowCount.toLocaleString(locale) })} · {location(f, t)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Slots do estudo: até 5 fontes; os eixos de referência não ocupam slot. */
export function FontesBar({ fichas, eixos, concepts, selected }: { fichas: Ficha[]; eixos: string[]; concepts: FichaConcept[]; selected: string[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const [catalogo, setCatalogo] = useState(false);
  const close = () => setOpen(null);
  const ref = useDismiss(open !== null, close);
  const chosen = selected.map((n) => fichas.find((f) => f.name === n)).filter((f): f is Ficha => Boolean(f));
  const available = fichas.filter((f) => !selected.includes(f.name));
  const full = chosen.length >= MAX_FONTES;
  const closeCatalogo = useCallback(() => setCatalogo(false), []);
  const remove = (name: string) => {
    setFontes(selected.filter((n) => n !== name));
    close();
  };

  return (
    <div ref={ref} className="relative flex flex-wrap items-center gap-1.5" role="group" aria-label={t("Fontes do estudo")}>
      <span className="text-xs text-muted" title={eixos.length ? t("Eixos fixos, fora da conta: {eixos}", { eixos: eixos.join(", ") }) : undefined}>
        {t("Fontes")} {chosen.length}/{MAX_FONTES}
      </span>
      {chosen.map((f) => (
        <span key={f.name} className="flex h-7 items-center rounded-full border border-border bg-panel text-xs">
          <button
            type="button"
            aria-expanded={open === f.name}
            className="max-w-56 truncate pl-2.5 pr-1 hover:text-accent"
            onClick={() => setOpen(open === f.name ? null : f.name)}
          >
            {f.title}
          </button>
          <button type="button" aria-label={t("Tirar {fonte} do estudo", { fonte: f.title })} className="h-7 w-6 rounded-r-full text-muted hover:text-foreground" onClick={() => remove(f.name)}>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="mx-auto">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </span>
      ))}
      {available.length > 0 && (
        <button
          type="button"
          disabled={full}
          aria-expanded={open === "+"}
          title={full ? t("O estudo já tem 5 fontes: tire uma para trocar.") : undefined}
          className="h-7 rounded-full border border-dashed border-border px-2.5 text-xs text-muted hover:border-muted hover:text-foreground disabled:opacity-50"
          onClick={() => setOpen(open === "+" ? null : "+")}
        >
          + {t("Fonte")}
        </button>
      )}
      <button
        type="button"
        className="h-7 rounded-full px-2 text-xs text-muted underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => {
          close();
          setCatalogo(true);
        }}
      >
        {t("Catálogo completo")}
      </button>
      {chosen.length === 0 && (
        <span className="text-xs text-muted">
          {t("nenhuma escolhida: o chat usa as {n} fontes curadas", { n: fichas.filter((f) => f.origin !== "study").length || "" })}
        </span>
      )}
      {catalogo && <CatalogoDialog fichas={fichas} selected={selected} onClose={closeCatalogo} />}

      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-border bg-background p-3 shadow-xl">
          {open === "+" ? (
            <FontePicker
              available={available}
              onPick={(name) => {
                setFontes([...selected, name]);
                close();
              }}
            />
          ) : (
            (() => {
              const f = chosen.find((x) => x.name === open);
              if (!f) return null;
              return (
                <>
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold">{f.title}</h3>
                    <button type="button" className="shrink-0 text-xs text-muted underline hover:text-foreground" onClick={() => remove(f.name)}>
                      {t("Tirar do estudo")}
                    </button>
                  </div>
                  <FichaCard f={f} others={chosen.filter((o) => o.name !== f.name)} concepts={concepts} />
                </>
              );
            })()
          )}
        </div>
      )}
    </div>
  );
}
