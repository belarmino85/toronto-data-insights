"use client";

import { useSyncExternalStore } from "react";

import { MAX_ENTRIES, type NotebookEntry } from "@/lib/notebook";
import type { Recorte } from "@/lib/chat/recorte";
import { MAX_ARTIFACTS, parseArtifacts, type Artifact } from "@/lib/study/artifact";

/* Estado do estudo que vive no navegador: caderno (localStorage), recorte (URL) e tema (classe no
   <html>, escolhida antes da pintura pelo script do layout). Lidos com useSyncExternalStore para não
   divergir entre servidor e cliente. */

// ---------- caderno ----------
const NOTEBOOK_KEY = "tdi-caderno";
const EMPTY: NotebookEntry[] = [];
const notebookListeners = new Set<() => void>();
let notebookCache: NotebookEntry[] | null = null;

function readNotebook(): NotebookEntry[] {
  if (notebookCache) return notebookCache;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(NOTEBOOK_KEY) ?? "[]");
    notebookCache = Array.isArray(parsed) ? (parsed as NotebookEntry[]) : [];
  } catch {
    notebookCache = [];
  }
  return notebookCache;
}

function writeNotebook(entries: NotebookEntry[]): boolean {
  notebookCache = entries;
  let ok = true;
  try {
    localStorage.setItem(NOTEBOOK_KEY, JSON.stringify(entries));
  } catch {
    ok = false;
  }
  notebookListeners.forEach((l) => l());
  return ok;
}

function subscribeNotebook(l: () => void) {
  notebookListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === NOTEBOOK_KEY) {
      notebookCache = null;
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    notebookListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useNotebook(): NotebookEntry[] {
  return useSyncExternalStore(subscribeNotebook, readNotebook, () => EMPTY);
}

/** Fixa um retrato; devolve false se o navegador recusou guardar (cota cheia). */
export function pinEntry(e: NotebookEntry): boolean {
  return writeNotebook([...readNotebook().filter((x) => x.id !== e.id), e].slice(-MAX_ENTRIES));
}
export function unpinEntry(id: string) {
  writeNotebook(readNotebook().filter((x) => x.id !== id));
}
export function restoreNotebook(entries: NotebookEntry[]) {
  writeNotebook(entries);
}

// ---------- recorte (na URL: ?regiao=10&de=2025&ate=2025) ----------
const RECORTE_EVENT = "tdi-recorte";

function subscribeLocation(l: () => void) {
  window.addEventListener(RECORTE_EVENT, l);
  window.addEventListener("popstate", l);
  return () => {
    window.removeEventListener(RECORTE_EVENT, l);
    window.removeEventListener("popstate", l);
  };
}

export function useRecorteSearch(): string {
  return useSyncExternalStore(subscribeLocation, () => window.location.search, () => "");
}

export function recorteFromSearch(search: string): Recorte {
  const p = new URLSearchParams(search);
  const r: Recorte = {};
  const ward = p.get("regiao");
  const from = p.get("de");
  const to = p.get("ate");
  if (ward) r.ward = ward;
  if (from) r.from = from;
  if (to) r.to = to;
  return r;
}

export function setRecorte(r: Recorte) {
  setParams([["regiao", r.ward], ["de", r.from], ["ate", r.to]]);
}

// ---------- fontes do estudo (na URL: ?fontes=bridge_structures,road_resurfacing) ----------
export function fontesFromSearch(search: string): string[] {
  return (new URLSearchParams(search).get("fontes") ?? "").split(",").filter(Boolean);
}

export function setFontes(list: string[]) {
  setParams([["fontes", list.join(",") || undefined]]);
}

function setParams(entries: readonly (readonly [string, string | undefined])[]) {
  const p = new URLSearchParams(window.location.search);
  for (const [k, v] of entries) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  const q = p.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${q ? `?${q}` : ""}${window.location.hash}`);
  window.dispatchEvent(new Event(RECORTE_EVENT));
}

// ---------- tema ----------
export const THEME_KEY = "tdi-tema";
const THEME_EVENT = "tdi-tema";

function subscribeTheme(l: () => void) {
  window.addEventListener(THEME_EVENT, l);
  return () => window.removeEventListener(THEME_EVENT, l);
}

export function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribeTheme, () => document.documentElement.classList.contains("dark"), () => true);
}

export function setDarkTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem(THEME_KEY, dark ? "escuro" : "claro");
  } catch {
    // sem localStorage: vale só nesta visita
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

// ---------- perfil de leitura (P1-08) ----------
// Muda o que aparece aberto, não o que é calculado: "simples" esconde o seletor de modelo e deixa
// SQL e detalhes fechados; "cientista" abre a consulta e o checklist da revisão crítica.
export const PERSONAS = ["simples", "analista", "cientista"] as const;
export type Persona = (typeof PERSONAS)[number];
const PERSONA_KEY = "tdi-perfil";
const PERSONA_EVENT = "tdi-perfil";

function subscribePersona(l: () => void) {
  window.addEventListener(PERSONA_EVENT, l);
  window.addEventListener("storage", l);
  return () => {
    window.removeEventListener(PERSONA_EVENT, l);
    window.removeEventListener("storage", l);
  };
}

function readPersona(): Persona {
  try {
    const v = localStorage.getItem(PERSONA_KEY);
    return (PERSONAS as readonly string[]).includes(v ?? "") ? (v as Persona) : "analista";
  } catch {
    return "analista";
  }
}

export function usePersona(): Persona {
  return useSyncExternalStore(subscribePersona, readPersona, () => "analista");
}

export function setPersona(p: Persona) {
  try {
    localStorage.setItem(PERSONA_KEY, p);
  } catch {
    // sem localStorage: vale só nesta visita
  }
  window.dispatchEvent(new Event(PERSONA_EVENT));
}

// ---------- artefatos ----------
const ARTIFACTS_KEY = "tdi-artefatos";
const NO_ARTIFACTS: Artifact[] = [];
const artifactListeners = new Set<() => void>();
let artifactCache: Artifact[] | null = null;

function readArtifacts(): Artifact[] {
  if (artifactCache) return artifactCache;
  try {
    artifactCache = parseArtifacts(JSON.parse(localStorage.getItem(ARTIFACTS_KEY) ?? "[]"));
  } catch {
    artifactCache = [];
  }
  return artifactCache;
}

function subscribeArtifacts(l: () => void) {
  artifactListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === ARTIFACTS_KEY) {
      artifactCache = null;
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    artifactListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useArtifacts(): Artifact[] {
  return useSyncExternalStore(subscribeArtifacts, readArtifacts, () => NO_ARTIFACTS);
}

/** Grava a lista inteira; devolve false se o navegador recusou (cota cheia). */
export function saveArtifacts(list: Artifact[]): boolean {
  artifactCache = list.slice(0, MAX_ARTIFACTS);
  let ok = true;
  try {
    localStorage.setItem(ARTIFACTS_KEY, JSON.stringify(artifactCache));
  } catch {
    ok = false;
  }
  artifactListeners.forEach((l) => l());
  return ok;
}

export function upsertArtifact(a: Artifact): boolean {
  const list = readArtifacts();
  const i = list.findIndex((x) => x.id === a.id);
  return saveArtifacts(i >= 0 ? list.map((x) => (x.id === a.id ? a : x)) : [a, ...list]);
}

// ---------- painel do estudo ----------
export type PanelTab = "mapa" | "dados" | "artefatos" | "caderno";
export type PanelState = { open: boolean; tab: PanelTab; wide: boolean; active: string | null };
const PANEL_EVENT = "tdi-painel";
const CLOSED: PanelState = { open: false, tab: "mapa", wide: false, active: null };
let panel: PanelState = CLOSED;

function subscribePanel(l: () => void) {
  window.addEventListener(PANEL_EVENT, l);
  return () => window.removeEventListener(PANEL_EVENT, l);
}

/** Estado do painel lateral (aberto, aba, largura, artefato ativo), compartilhado entre componentes. */
export function usePanel(): PanelState {
  return useSyncExternalStore(subscribePanel, () => panel, () => CLOSED);
}

export function setPanel(change: Partial<PanelState>) {
  panel = { ...panel, ...change };
  window.dispatchEvent(new Event(PANEL_EVENT));
}
