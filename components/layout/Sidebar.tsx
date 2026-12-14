"use client";

import { useEffect, useState } from "react";

import { MAX_FONTES, type Ficha, type FichaConcept } from "@/lib/chat/fontes";
import type { Recorte } from "@/lib/chat/recorte";

import { useI18n } from "../i18n";
import { FontesBar } from "../study/FontesBar";
import { LangSwitch } from "../study/LangSwitch";
import { PersonaSwitch } from "../study/PersonaSwitch";
import { RecorteBar } from "../study/RecorteBar";
import { setDarkTheme, setLayout, useDarkTheme } from "../study/stores";
import { ThemeToggle } from "../study/ThemeToggle";
import { IconChat, IconCrop, IconDatabase, IconGlobe, IconMoon, IconSidebar, IconSliders, IconSun } from "./icons";

type Ward = { ward: string; name: string };
type Section = "fontes" | "recorte" | "modo";

type Props = {
  expanded: boolean;
  fichas: Ficha[];
  eixos: string[];
  concepts: FichaConcept[];
  selected: string[];
  wards: Ward[];
  onWards: (w: Ward[]) => void;
  recorte: Recorte;
  canReset: boolean;
  onNewConversation: () => void;
};

function Heading({ n, title, aside, id }: { n: number; title: string; aside?: React.ReactNode; id: string }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 id={id} className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-foreground">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/15 text-[11px] text-accent">{n}</span>
        {title}
      </h2>
      {aside}
    </div>
  );
}

/**
 * Barra esquerda: monta o estudo (fontes, recorte, modo) na ordem em que ele é montado; tema e
 * idioma ficam presos ao rodapé. Recolhida, vira um trilho de ícones que reabre na seção clicada.
 */
export function Sidebar(p: Props) {
  const { t } = useI18n();
  const dark = useDarkTheme();
  const [focus, setFocus] = useState<Section | null>(null);
  const recorteOn = Boolean(p.recorte.ward || p.recorte.from || p.recorte.to);
  const n = p.selected.length;

  // Reaberta por um ícone do trilho: leva à seção escolhida.
  useEffect(() => {
    if (!p.expanded || !focus) return;
    document.getElementById(`secao-${focus}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [p.expanded, focus]);

  const open = (s: Section | null) => {
    setFocus(s);
    setLayout({ sidebar: true });
  };
  const rail = "relative flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-foreground";

  if (!p.expanded) {
    return (
      <nav aria-label={t("Configurações do estudo")} className="flex h-dvh w-12 shrink-0 flex-col items-center gap-1 border-r border-border bg-panel/40 py-2">
        <button type="button" className={rail} onClick={() => open(null)} aria-label={t("Abrir a barra lateral")} title={t("Abrir a barra lateral")}>
          <IconSidebar />
        </button>
        <button type="button" className={rail} onClick={p.onNewConversation} disabled={!p.canReset} aria-label={t("Nova conversa")} title={t("Nova conversa")}>
          <IconChat />
        </button>
        <div className="my-1 h-px w-6 bg-border" />
        <button type="button" className={rail} onClick={() => open("fontes")} aria-label={t("Fontes do estudo")} title={t("Fontes do estudo")}>
          <IconDatabase />
          <span className={`absolute -right-0.5 -top-0.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 ${n ? "bg-accent text-white" : "bg-[var(--series-4)] text-black"}`}>{n || "!"}</span>
        </button>
        <button type="button" className={rail} onClick={() => open("recorte")} aria-label={t("Recorte do estudo")} title={t("Recorte do estudo")}>
          <IconCrop />
          {recorteOn && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />}
        </button>
        <button type="button" className={rail} onClick={() => open("modo")} aria-label={t("Modo de operação")} title={t("Modo de operação")}>
          <IconSliders />
        </button>
        <div className="mt-auto flex flex-col items-center gap-1">
          <button type="button" className={rail} onClick={() => setDarkTheme(!dark)} aria-label={dark ? t("Usar tema claro") : t("Usar tema escuro")} title={dark ? t("Claro") : t("Escuro")}>
            {dark ? <IconSun /> : <IconMoon />}
          </button>
          <button type="button" className={rail} onClick={() => open(null)} aria-label={t("Idioma")} title={t("Idioma")}>
            <IconGlobe />
          </button>
        </div>
      </nav>
    );
  }

  return (
    <>
      {/* Em tela estreita a barra cobre o chat: o fundo escuro fecha ao toque. */}
      <button type="button" aria-label={t("Recolher a barra lateral")} className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setLayout({ sidebar: false })} />
      <aside
        aria-label={t("Configurações do estudo")}
        className="fixed inset-y-0 left-0 z-40 flex h-dvh w-72 shrink-0 flex-col border-r border-border bg-background shadow-xl lg:static lg:z-auto lg:bg-panel/40 lg:shadow-none"
      >
        <div className="flex items-start justify-between gap-2 px-4 pb-3 pt-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Toronto Data Insights</p>
            <p className="text-[11px] leading-snug text-muted">{t("Dados abertos de Toronto cruzados por célula H3, ward e mês. Respostas descritivas.")}</p>
          </div>
          <button
            type="button"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-foreground"
            onClick={() => setLayout({ sidebar: false })}
            aria-label={t("Recolher a barra lateral")}
            title={t("Recolher a barra lateral")}
          >
            <IconSidebar />
          </button>
        </div>
        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={p.onNewConversation}
            disabled={!p.canReset}
            className="flex h-8 w-full items-center justify-center gap-2 rounded-md border border-border bg-background text-xs hover:border-muted disabled:opacity-50"
          >
            <IconChat size={14} /> {t("Nova conversa")}
          </button>
        </div>

        <div className="scroll-thin min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-4">
          <section aria-labelledby="secao-fontes" className={`rounded-lg border p-3 ${n ? "border-border bg-background" : "border-[var(--series-4)] bg-background"}`}>
            <Heading
              n={1}
              id="secao-fontes"
              title={t("Fontes do estudo")}
              aside={
                <span className={`rounded-full px-1.5 py-px text-[10px] font-medium ${n ? "bg-accent/15 text-accent" : "bg-[var(--series-4)]/20 text-foreground"}`}>
                  {n ? `${n}/${MAX_FONTES}` : t("Necessário")}
                </span>
              }
            />
            <FontesBar fichas={p.fichas} eixos={p.eixos} concepts={p.concepts} selected={p.selected} />
          </section>

          <section aria-labelledby="secao-recorte">
            <Heading
              n={2}
              id="secao-recorte"
              title={t("Recorte")}
              aside={recorteOn ? <span className="rounded-full bg-accent/15 px-1.5 py-px text-[10px] font-medium text-accent">{t("ativo")}</span> : undefined}
            />
            <RecorteBar wards={p.wards} onWards={p.onWards} />
          </section>

          <section aria-labelledby="secao-modo">
            <Heading n={3} id="secao-modo" title={t("Modo de operação")} />
            <PersonaSwitch />
          </section>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3">
          <ThemeToggle />
          <LangSwitch />
        </div>
      </aside>
    </>
  );
}
