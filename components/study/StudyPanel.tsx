"use client";

import { useRef, useSyncExternalStore } from "react";

import type { Ficha } from "@/lib/chat/fontes";
import type { Recorte } from "@/lib/chat/recorte";

import { IconBook, IconChart, IconChevron, IconMap, IconTable, IconX } from "../layout/icons";
import { useI18n } from "../i18n";
import { Artifacts } from "./Artifacts";
import { NotebookContent } from "./Notebook";
import { setLayout, setPanel, useArtifacts, useLayout, useNotebook, usePanel, useSelecoes, type PanelTab } from "./stores";
import { StudyMap } from "./StudyMap";
import { Tabela } from "./Tabela";

type Props = {
  fichas: Ficha[];
  selected: string[];
  recorte: Recorte;
  wards: { ward: string; name: string }[];
  wardName: (w: string) => string | null;
  onNotice: (t: string) => void;
  /** largura ocupada pela barra esquerda (px), para o limite do redimensionamento */
  reserved: number;
};

/** largura mínima do conteúdo do painel e do chat (px) */
export const PANEL_MIN = 320;
const CHAT_MIN = 420;
const RAIL = 56;
/** a partir daqui o painel divide a tela; abaixo, abre por cima do chat */
const SPLIT_AT = 1024;

const subscribeResize = (l: () => void) => {
  window.addEventListener("resize", l);
  return () => window.removeEventListener("resize", l);
};
const useViewport = () => useSyncExternalStore(subscribeResize, () => window.innerWidth, () => 1440);

const ICON: Record<PanelTab, (p: { size?: number }) => React.ReactNode> = { mapa: IconMap, dados: IconTable, artefatos: IconChart, caderno: IconBook };

/**
 * Painel direito em abas (Mapa, Dados, Artefatos, Caderno). O trilho com as abas fica sempre na
 * borda direita; o conteúdo abre à esquerda dele e a largura muda arrastando a borda esquerda,
 * entre um mínimo e o máximo que ainda deixa espaço para o chat.
 */
export function StudyPanel(props: Props) {
  const { open, tab } = usePanel();
  const { panelWidth } = useLayout();
  const { t } = useI18n();
  const notebook = useNotebook();
  const artifacts = useArtifacts();
  const selecoes = useSelecoes();
  const vw = useViewport();
  const split = vw >= SPLIT_AT;
  const max = Math.max(PANEL_MIN, vw - props.reserved - RAIL - CHAT_MIN);
  const width = Math.min(Math.max(panelWidth, PANEL_MIN), max);
  const drag = useRef<{ x: number; w: number } | null>(null);

  const tabs: { id: PanelTab; label: string; count?: number }[] = [
    { id: "mapa", label: t("Mapa") },
    { id: "dados", label: t("Dados"), count: selecoes.length || undefined },
    { id: "artefatos", label: t("Artefatos"), count: artifacts.length || undefined },
    { id: "caderno", label: t("Caderno"), count: notebook.length || undefined },
  ];

  const choose = (id: PanelTab) => {
    if (open && tab === id) {
      setPanel({ open: false });
      return;
    }
    // A grade de dados pede mais espaço: abre larga se o painel estiver estreito.
    if (id === "dados" && width < 640) setLayout({ panelWidth: Math.min(760, max) });
    setPanel({ open: true, tab: id });
  };

  const resizeTo = (w: number, persist: boolean) => setLayout({ panelWidth: Math.round(Math.min(Math.max(w, PANEL_MIN), max)) }, persist);

  return (
    <div className="flex h-dvh shrink-0">
      {open && (
        <aside
          aria-label={t("Painel do estudo")}
          style={split ? { width } : undefined}
          className={`relative flex flex-col border-l border-border bg-background ${split ? "" : "fixed inset-y-0 left-0 right-14 z-30 shadow-xl"}`}
        >
          {split && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("Largura do painel")}
              aria-valuemin={PANEL_MIN}
              aria-valuemax={max}
              aria-valuenow={width}
              tabIndex={0}
              title={t("Arraste para mudar a largura")}
              className="group absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none outline-none"
              onPointerDown={(e) => {
                drag.current = { x: e.clientX, w: width };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (drag.current) resizeTo(drag.current.w + drag.current.x - e.clientX, false);
              }}
              onPointerUp={(e) => {
                if (!drag.current) return;
                resizeTo(drag.current.w + drag.current.x - e.clientX, true);
                drag.current = null;
              }}
              onDoubleClick={() => resizeTo(480, true)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") resizeTo(width + 32, true);
                else if (e.key === "ArrowRight") resizeTo(width - 32, true);
                else return;
                e.preventDefault();
              }}
            >
              <span className="mx-auto block h-full w-0.5 bg-transparent transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <h2 className="text-sm font-semibold">{tabs.find((x) => x.id === tab)?.label}</h2>
            <button type="button" className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-foreground" aria-label={t("Recolher o painel")} onClick={() => setPanel({ open: false })}>
              <IconX size={14} />
            </button>
          </div>
          <div role="tabpanel" id={`painel-${tab}`} aria-labelledby={`aba-${tab}`} className={`min-h-0 flex-1 ${tab === "dados" ? "overflow-hidden" : "scroll-thin overflow-y-auto"}`}>
            {tab === "mapa" && <StudyMap fichas={props.fichas} selected={props.selected} recorte={props.recorte} wards={props.wards} />}
            {tab === "dados" && <Tabela fichas={props.fichas} selected={props.selected} recorte={props.recorte} wardName={props.wardName} onNotice={props.onNotice} />}
            {tab === "artefatos" && <Artifacts fichas={props.fichas} selected={props.selected} recorte={props.recorte} wardName={props.wardName} onNotice={props.onNotice} />}
            {tab === "caderno" && <NotebookContent />}
          </div>
        </aside>
      )}
      <nav aria-label={t("Painel do estudo")} className="relative z-30 flex w-14 flex-col items-center gap-1 border-l border-border bg-panel/40 py-2">
        <button
          type="button"
          onClick={() => (open ? setPanel({ open: false }) : choose(tab))}
          aria-label={open ? t("Recolher o painel") : t("Expandir o painel")}
          title={open ? t("Recolher o painel") : t("Expandir o painel")}
          className="mb-1 flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-foreground"
        >
          <IconChevron dir={open ? "right" : "left"} />
        </button>
        <div role="tablist" aria-orientation="vertical" aria-label={t("Painel do estudo")} className="flex flex-col gap-1">
          {tabs.map((x) => {
            const Icon = ICON[x.id];
            const on = open && tab === x.id;
            return (
              <button
                key={x.id}
                type="button"
                role="tab"
                id={`aba-${x.id}`}
                aria-selected={on}
                aria-controls={`painel-${x.id}`}
                onClick={() => choose(x.id)}
                title={x.label}
                className={`relative flex w-12 flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] ${on ? "bg-accent/15 text-accent" : "text-muted hover:bg-panel hover:text-foreground"}`}
              >
                <Icon size={18} />
                {x.label}
                {x.count !== undefined && <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[9px] leading-4 text-white">{x.count}</span>}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
