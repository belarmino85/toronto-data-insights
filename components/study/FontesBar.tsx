"use client";

import { useCallback, useState } from "react";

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

/**
 * Fontes do estudo, na barra lateral: até 5; os eixos de referência não ocupam vaga. A ficha de
 * cada fonte abre na própria barra; "Adicionar fonte" abre o catálogo completo, onde as prontas
 * para cruzar vêm primeiro e entram com um clique.
 */
export function FontesBar({ fichas, eixos, concepts, selected }: { fichas: Ficha[]; eixos: string[]; concepts: FichaConcept[]; selected: string[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const [catalogo, setCatalogo] = useState(false);
  const chosen = selected.map((n) => fichas.find((f) => f.name === n)).filter((f): f is Ficha => Boolean(f));
  const full = chosen.length >= MAX_FONTES;
  const closeCatalogo = useCallback(() => setCatalogo(false), []);
  const remove = (name: string) => {
    setFontes(selected.filter((n) => n !== name));
    setOpen(null);
  };

  return (
    <div className="space-y-2" role="group" aria-label={t("Fontes do estudo")}>
      {chosen.length === 0 && (
        <p className="rounded-md border border-dashed border-border bg-panel px-2.5 py-2 text-[11px] leading-relaxed text-muted">
          {t("Escolha ao menos uma fonte para usar Dados, Mapa e estudos. Sem fonte, o chat responde com as {n} fontes curadas.", { n: fichas.filter((f) => f.origin !== "study").length || "" })}
        </p>
      )}
      {chosen.length > 0 && (
        <ul className="space-y-1">
          {chosen.map((f) => (
            <li key={f.name} className="rounded-md border border-border bg-background">
              <div className="flex items-center">
                <button
                  type="button"
                  aria-expanded={open === f.name}
                  className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-xs hover:text-accent"
                  onClick={() => setOpen(open === f.name ? null : f.name)}
                  title={f.title}
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${f.origin === "study" ? "bg-[var(--series-3)]" : "bg-accent"}`} aria-hidden="true" />
                  <span className="truncate">{f.title}</span>
                </button>
                <button type="button" aria-label={t("Tirar {fonte} do estudo", { fonte: f.title })} className="flex h-7 w-7 shrink-0 items-center justify-center text-muted hover:text-foreground" onClick={() => remove(f.name)}>
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              {open === f.name && (
                <div className="border-t border-border px-2 py-2">
                  <FichaCard f={f} others={chosen.filter((o) => o.name !== f.name)} concepts={concepts} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        disabled={full}
        aria-haspopup="dialog"
        title={full ? t("O estudo já tem 5 fontes: tire uma para trocar.") : undefined}
        className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-md border text-xs disabled:opacity-50 ${
          chosen.length === 0 ? "border-accent bg-accent text-white hover:opacity-90" : "border-dashed border-border text-muted hover:border-muted hover:text-foreground"
        }`}
        onClick={() => setCatalogo(true)}
      >
        <span aria-hidden="true">+</span> {t("Adicionar fonte")}
      </button>
      {eixos.length > 0 && (
        <p className="text-[11px] text-muted" title={t("Eixos fixos, fora da conta: {eixos}", { eixos: eixos.join(", ") })}>
          {t("+ eixos de referência")}
        </p>
      )}
      {catalogo && <CatalogoDialog fichas={fichas} selected={selected} onClose={closeCatalogo} />}
    </div>
  );
}
