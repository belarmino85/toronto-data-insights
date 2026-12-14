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

/**
 * Fontes do estudo, na barra lateral: até 5; os eixos de referência não ocupam vaga. A ficha de
 * cada fonte e a lista para adicionar abrem na própria barra, sem sobrepor o chat.
 */
export function FontesBar({ fichas, eixos, concepts, selected }: { fichas: Ficha[]; eixos: string[]; concepts: FichaConcept[]; selected: string[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const [catalogo, setCatalogo] = useState(false);
  const chosen = selected.map((n) => fichas.find((f) => f.name === n)).filter((f): f is Ficha => Boolean(f));
  const available = fichas.filter((f) => !selected.includes(f.name));
  const full = chosen.length >= MAX_FONTES;
  const closeCatalogo = useCallback(() => setCatalogo(false), []);
  const remove = (name: string) => {
    setFontes(selected.filter((n) => n !== name));
    setOpen(null);
  };

  return (
    <div className="space-y-2" role="group" aria-label={t("Fontes do estudo")}>
      {chosen.length === 0 && (
        <p className="rounded-md border border-dashed border-[var(--series-4)] bg-[var(--series-4)]/10 px-2.5 py-2 text-[11px] leading-relaxed text-foreground">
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
      {available.length > 0 && (
        <button
          type="button"
          disabled={full}
          aria-expanded={open === "+"}
          title={full ? t("O estudo já tem 5 fontes: tire uma para trocar.") : undefined}
          className={`flex h-8 w-full items-center justify-center gap-1.5 rounded-md border text-xs disabled:opacity-50 ${
            chosen.length === 0 ? "border-accent bg-accent text-white hover:opacity-90" : "border-dashed border-border text-muted hover:border-muted hover:text-foreground"
          }`}
          onClick={() => setOpen(open === "+" ? null : "+")}
        >
          <span aria-hidden="true">+</span> {t("Adicionar fonte")}
        </button>
      )}
      {open === "+" && (
        <div className="rounded-md border border-border bg-background p-2">
          <FontePicker
            available={available}
            onPick={(name) => {
              setFontes([...selected, name]);
              setOpen(null);
            }}
          />
        </div>
      )}
      <div className="flex items-center justify-between text-[11px] text-muted">
        <button type="button" className="underline-offset-2 hover:text-foreground hover:underline" onClick={() => setCatalogo(true)}>
          {t("Catálogo completo")}
        </button>
        {eixos.length > 0 && <span title={t("Eixos fixos, fora da conta: {eixos}", { eixos: eixos.join(", ") })}>{t("+ eixos de referência")}</span>}
      </div>
      {catalogo && <CatalogoDialog fichas={fichas} selected={selected} onClose={closeCatalogo} />}
    </div>
  );
}
