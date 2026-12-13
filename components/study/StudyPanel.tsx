"use client";

import type { Ficha } from "@/lib/chat/fontes";
import type { Recorte } from "@/lib/chat/recorte";

import { useI18n } from "../i18n";
import { Artifacts } from "./Artifacts";
import { NotebookContent } from "./Notebook";
import { setPanel, useArtifacts, useNotebook, usePanel, type PanelTab } from "./stores";
import { StudyMap } from "./StudyMap";
import { Tabela } from "./Tabela";

type Props = {
  fichas: Ficha[];
  selected: string[];
  recorte: Recorte;
  wards: { ward: string; name: string }[];
  wardName: (w: string) => string | null;
  onNotice: (t: string) => void;
};

/** Painel lateral do estudo em abas: Mapa, Dados, Artefatos e Caderno. Recolhível e alargável; a aba Dados abre larga. */
export function StudyPanel(props: Props) {
  const { tab, wide } = usePanel();
  const { t } = useI18n();
  const notebook = useNotebook();
  const artifacts = useArtifacts();
  const tabs: { id: PanelTab; label: string; count?: number }[] = [
    { id: "mapa", label: t("Mapa") },
    { id: "dados", label: t("Dados") },
    { id: "artefatos", label: t("Artefatos"), count: artifacts.length },
    { id: "caderno", label: t("Caderno"), count: notebook.length },
  ];
  const btn = "h-8 w-8 rounded-md border border-border text-muted hover:text-foreground";

  return (
    <aside
      aria-label={t("Painel do estudo")}
      className={`fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-border bg-background shadow-xl lg:static lg:z-auto lg:shadow-none ${tab === "dados" ? (wide ? "lg:w-[min(80rem,75vw)]" : "lg:w-[min(56rem,60vw)]") : wide ? "max-w-3xl lg:w-[48rem]" : "max-w-md lg:w-[28rem]"}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div role="tablist" aria-label={t("Painel do estudo")} className="flex gap-1">
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              id={`aba-${x.id}`}
              aria-selected={tab === x.id}
              aria-controls={`painel-${x.id}`}
              onClick={() => setPanel({ tab: x.id })}
              className={`flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs ${tab === x.id ? "bg-panel font-medium text-foreground" : "text-muted hover:text-foreground"}`}
            >
              {x.label}
              {x.count !== undefined && <span className="min-w-5 rounded-full bg-background px-1.5 text-center text-[11px] text-muted">{x.count}</span>}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className={`${btn} hidden lg:block`} aria-label={wide ? t("Estreitar o painel") : t("Alargar o painel")} title={wide ? t("Estreitar") : t("Alargar")} onClick={() => setPanel({ wide: !wide })}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" className="mx-auto">
              {wide ? <path d="M14 6l6 6-6 6M4 6l6 6-6 6" /> : <path d="M10 6l-6 6 6 6M20 6l-6 6 6 6" />}
            </svg>
          </button>
          <button type="button" className={btn} aria-label={t("Fechar o painel")} onClick={() => setPanel({ open: false })}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" className="mx-auto">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>
      <div role="tabpanel" id={`painel-${tab}`} aria-labelledby={`aba-${tab}`} className={`min-h-0 flex-1 ${tab === "dados" ? "overflow-hidden" : "overflow-y-auto"}`}>
        {tab === "mapa" && <StudyMap fichas={props.fichas} selected={props.selected} recorte={props.recorte} wards={props.wards} />}
        {tab === "dados" && <Tabela fichas={props.fichas} selected={props.selected} recorte={props.recorte} wardName={props.wardName} onNotice={props.onNotice} />}
        {tab === "artefatos" && <Artifacts fichas={props.fichas} selected={props.selected} recorte={props.recorte} wardName={props.wardName} onNotice={props.onNotice} />}
        {tab === "caderno" && <NotebookContent />}
      </div>
    </aside>
  );
}
