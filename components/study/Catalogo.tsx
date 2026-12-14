"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { Ficha } from "@/lib/chat/fontes";
import {
  ATUALIZADO_OPCOES,
  contagens,
  dicaVazio,
  proximas,
  etiquetas,
  FILTROS_VAZIOS,
  filtra,
  FREQ_PT,
  LENTES,
  MAX_FONTES,
  MIN_REG_OPCOES,
  ordena,
  parseCatalogo,
  registros,
  remove,
  TEMA_PT,
  temMapa,
  TIPO_PT,
  type Catalogo,
  type CatItem,
  type Filtros,
} from "@/lib/catalogo/filtro";

import type { T } from "@/lib/i18n";

import { useI18n } from "../i18n";
import { setFontes } from "./stores";

const PAGE = 40;
/** Data do catálogo (AAAA-MM-DD) no formato do idioma. */
const dataL = (d: string | null, locale: string, t: T) =>
  d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC" }) : t("sem data");

let catalogoP: Promise<Catalogo | null> | null = null;
function loadCatalogo() {
  catalogoP ??= fetch("/catalogo.json")
    .then((r) => r.json())
    .then(parseCatalogo);
  catalogoP.catch(() => {
    catalogoP = null;
  });
  return catalogoP;
}

// ---------- pedidos que este navegador já fez ----------
const PEDIDOS_KEY = "tdi-pedidos";
const PEDIDOS_EVENT = "tdi-pedidos";
let pedidosRaw: string | null = null;
let pedidosCache: string[] = [];
function meusPedidos(): string[] {
  const raw = localStorage.getItem(PEDIDOS_KEY);
  if (raw !== pedidosRaw) {
    pedidosRaw = raw;
    try {
      const v = JSON.parse(raw ?? "[]") as unknown;
      pedidosCache = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-200) : [];
    } catch {
      pedidosCache = [];
    }
  }
  return pedidosCache;
}
function useMeusPedidos() {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener(PEDIDOS_EVENT, l);
      window.addEventListener("storage", l);
      return () => {
        window.removeEventListener(PEDIDOS_EVENT, l);
        window.removeEventListener("storage", l);
      };
    },
    meusPedidos,
    () => [] as string[],
  );
}
function guardaPedido(id: string) {
  try {
    localStorage.setItem(PEDIDOS_KEY, JSON.stringify([...meusPedidos().filter((x) => x !== id), id].slice(-200)));
  } catch {
    // sem espaço: o pedido já foi para o servidor
  }
  window.dispatchEvent(new Event(PEDIDOS_EVENT));
}

const sel = "h-8 w-full rounded-md border border-border bg-background px-1.5 text-xs text-foreground";
const chip = (on: boolean) =>
  `h-7 rounded-full border px-2.5 text-xs ${on ? "border-accent bg-accent/15 text-foreground" : "border-border text-muted hover:border-muted hover:text-foreground"}`;

/** Catálogo completo: os datasets do portal, filtrados no navegador; prontos entram no estudo, os demais podem ser pedidos. */
export function CatalogoDialog({ fichas, selected, onClose }: { fichas: Ficha[]; selected: string[]; onClose: () => void }) {
  const { t, locale } = useI18n();
  const nf = { format: (x: number) => x.toLocaleString(locale) };
  const dataBR = (d: string | null) => dataL(d, locale, t);
  const [cat, setCat] = useState<Catalogo | null | "erro">(null);
  const [f, setF] = useState<Filtros>(FILTROS_VAZIOS);
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [pedidos, setPedidos] = useState<Record<string, number>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const hoje = useMemo(() => new Date(), []);

  useEffect(() => {
    loadCatalogo().then((c) => setCat(c ?? "erro"), () => setCat("erro"));
    fetch("/api/pedidos")
      .then((r) => r.json())
      .then((j: { ok: boolean; pedidos?: Record<string, number> }) => j.ok && setPedidos(j.pedidos ?? {}))
      .catch(() => {});
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const itens = useMemo(() => (cat && cat !== "erro" ? cat.itens : []), [cat]);
  const result = useMemo(() => ordena(filtra(itens, f, hoje), f.q), [itens, f, hoje]);
  const c = useMemo(
    () => ({
      lente: contagens(itens, f, "lente", hoje),
      tema: contagens(itens, f, "tema", hoje),
      freq: contagens(itens, f, "freq", hoje),
      orgao: contagens(itens, f, "orgao", hoje),
      atualizado: contagens(itens, f, "atualizado", hoje),
      minReg: contagens(itens, f, "minReg", hoje),
      mapa: contagens(itens, f, "mapa", hoje),
      pronto: contagens(itens, f, "pronto", hoje),
      docs: contagens(itens, f, "docs", hoje),
      aposentados: contagens(itens, f, "aposentados", hoje),
    }),
    [itens, f, hoje],
  );
  const set = (patch: Partial<Filtros>) => {
    setF((x) => ({ ...x, ...patch }));
    setLimit(PAGE);
  };
  const tags = etiquetas(f, t);
  const dica = result.length === 0 && itens.length ? dicaVazio(itens, f, hoje, t) : null;
  // Busca sem nenhum resultado: as fontes que casam mais termos, em vez de um beco sem saída.
  const perto = useMemo(() => (result.length === 0 && f.q.trim() ? proximas(itens, f.q) : []), [result.length, itens, f.q]);
  const item = open ? itens.find((i) => i.id === open) : undefined;
  const orgaos = useMemo(() => [...new Set(itens.map((i) => i.o).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [itens]);
  const n = (m: Map<string, number>, k: string) => m.get(k) ?? 0;

  const chosen = selected.map((s) => fichas.find((x) => x.name === s)).filter((x): x is Ficha => Boolean(x));
  const full = selected.length >= MAX_FONTES;
  const label = "block space-y-1";
  const grupo = "text-[11px] font-medium uppercase tracking-wide text-muted";
  const filtros = (
    <div className="space-y-4 text-xs">
      <div className="space-y-1.5">
        <p className={grupo}>{t("Disponibilidade")}</p>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={f.pronto} className={chip(f.pronto)} onClick={() => set({ pronto: !f.pronto })}>
            {t("Pronto para cruzar")} ({n(c.pronto, "true")})
          </button>
          <button type="button" aria-pressed={f.mapa} className={chip(f.mapa)} onClick={() => set({ mapa: !f.mapa })}>
            {t("Tem mapa")} ({n(c.mapa, "true")})
          </button>
        </div>
      </div>
      <div className="space-y-1.5" role="group" aria-label={t("Lentes prontas")}>
        <p className={grupo}>{t("Lentes prontas")}</p>
        <div className="flex flex-wrap gap-1.5">
          {LENTES.map((l) => (
            <button key={l.id} type="button" aria-pressed={f.lente === l.id} className={chip(f.lente === l.id)} onClick={() => set({ lente: f.lente === l.id ? "" : l.id })}>
              {t(l.label)} ({n(c.lente, l.id)})
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-2.5">
        <p className={grupo}>{t("Mais filtros")}</p>
        <label className={label}>
          <span className="text-muted">{t("Tema")}</span>
          <select className={sel} value={f.tema} onChange={(e) => set({ tema: e.target.value })}>
            <option value="">{t("todos")}</option>
            {Object.keys(TEMA_PT).map((k) => (
              <option key={k} value={k} disabled={!n(c.tema, k) && f.tema !== k}>
                {t(TEMA_PT[k])} ({n(c.tema, k)})
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          <span className="text-muted">{t("Atualizado há até")}</span>
          <select className={sel} value={f.atualizado} onChange={(e) => set({ atualizado: Number(e.target.value) })}>
            {ATUALIZADO_OPCOES.map((o) => (
              <option key={o.dias} value={o.dias}>
                {t(o.label)} ({n(c.atualizado, String(o.dias))})
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          <span className="text-muted">{t("Frequência de atualização")}</span>
          <select className={sel} value={f.freq} onChange={(e) => set({ freq: e.target.value })}>
            <option value="">{t("todas")}</option>
            {Object.keys(FREQ_PT).map((k) => (
              <option key={k} value={k} disabled={!n(c.freq, k) && f.freq !== k}>
                {t(FREQ_PT[k])} ({n(c.freq, k)})
              </option>
            ))}
          </select>
        </label>
        <label className={label} title={t("Só os datasets prontos para cruzar têm contagem de registros.")}>
          <span className="text-muted">{t("Mínimo de registros")}</span>
          <select className={sel} value={f.minReg} onChange={(e) => set({ minReg: Number(e.target.value) })}>
            {MIN_REG_OPCOES.map((m) => (
              <option key={m} value={m}>
                {m ? t("{n} ({k}, só prontos)", { n: nf.format(m), k: n(c.minReg, String(m)) }) : t("qualquer ({k})", { k: n(c.minReg, "0") })}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          <span className="text-muted">{t("Órgão")}</span>
          <select className={sel} value={f.orgao} onChange={(e) => set({ orgao: e.target.value })}>
            <option value="">{t("todos")}</option>
            {orgaos.map((o) => (
              <option key={o} value={o} disabled={!n(c.orgao, o) && f.orgao !== o}>
                {o} ({n(c.orgao, o)})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="space-y-1.5">
        <p className={grupo}>{t("Avançado")}</p>
        <label className="flex items-start gap-1.5">
          <input type="checkbox" className="mt-0.5" checked={f.docs} onChange={(e) => set({ docs: e.target.checked })} />
          <span>
            {t("Incluir documentos e sites")} ({n(c.docs, "true")})
          </span>
        </label>
        <label className="flex items-start gap-1.5">
          <input type="checkbox" className="mt-0.5" checked={f.aposentados} onChange={(e) => set({ aposentados: e.target.checked })} />
          <span>
            {t("Incluir aposentados")} ({n(c.aposentados, "true")})
          </span>
        </label>
        <p className="leading-relaxed text-muted">{t("O perfil medido (registros, período e cobertura por ward) aparece na ficha dos datasets prontos.")}</p>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-40 flex items-stretch justify-center bg-black/50 p-0 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="catalogo-titulo" className="flex w-full max-w-7xl flex-col overflow-hidden border border-border bg-background shadow-2xl sm:rounded-xl">
        <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 id="catalogo-titulo" className="text-base font-semibold">
              {t("Catálogo de dados abertos de Toronto")}
            </h2>
            <p className="text-xs text-muted">
              {cat && cat !== "erro"
                ? t("{total} datasets · {prontos} prontos para cruzar · metadados de {data}, lidos uma vez por dia", { total: nf.format(cat.total), prontos: nf.format(itens.filter((i) => i.s?.length).length), data: dataBR(cat.gerado.slice(0, 10)) })
                : cat === "erro"
                  ? t("Não foi possível carregar o catálogo.")
                  : t("Carregando o catálogo...")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" className="h-8 rounded-md bg-accent px-3 text-xs font-medium text-white hover:opacity-90" onClick={onClose}>
              {t("Concluir")}
            </button>
            <button type="button" aria-label={t("Fechar o catálogo")} className="h-8 w-8 rounded-md border border-border text-muted hover:text-foreground" onClick={onClose}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" className="mx-auto">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-panel/50 px-4 py-2 text-xs" aria-live="polite">
          <span className="font-medium">{t("No estudo: {n} de {max}", { n: selected.length, max: MAX_FONTES })}</span>
          {chosen.length === 0 && <span className="text-muted">{t("nenhuma fonte ainda. Os datasets \"pronto para cruzar\" aparecem primeiro e entram com um clique.")}</span>}
          {chosen.map((x) => (
            <span key={x.name} className="flex h-6 items-center rounded-full border border-border bg-background pl-2.5 text-[11px]">
              {x.title}
              <button type="button" aria-label={t("Tirar {fonte} do estudo", { fonte: x.title })} className="h-6 w-6 rounded-r-full text-muted hover:text-foreground" onClick={() => setFontes(selected.filter((s) => s !== x.name))}>
                <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="mx-auto">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </span>
          ))}
        </div>

        <div className="space-y-2 border-b border-border px-4 py-3">
          <div className="relative">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              ref={searchRef}
              type="search"
              value={f.q}
              onChange={(e) => set({ q: e.target.value })}
              placeholder={t("Buscar por palavra-chave (ex.: pontes, árvores, ônibus)")}
              aria-label={t("Buscar no catálogo por palavra-chave")}
              aria-describedby="catalogo-busca-ajuda"
              className="h-9 w-full rounded-md border border-border bg-panel pl-8 pr-2 text-sm outline-none focus:border-accent"
            />
          </div>
          <p id="catalogo-busca-ajuda" className="text-[11px] text-muted">
            {t("Procura cada palavra no título, na descrição, nas etiquetas e no órgão; com várias palavras, mostra os datasets que têm todas. Aceita português e inglês.")}
          </p>
          {tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label={t("Filtros ativos")}>
              {tags.map((tag) => (
                <span key={tag.chave} className="flex h-6 items-center rounded-full bg-panel pl-2.5 text-[11px]">
                  {tag.label}
                  <button type="button" aria-label={t("Remover o filtro {filtro}", { filtro: tag.label })} className="h-6 w-6 rounded-r-full text-muted hover:text-foreground" onClick={() => set(remove(f, tag.chave))}>
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" className="mx-auto">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </span>
              ))}
              <button type="button" className="text-[11px] text-muted underline hover:text-foreground" onClick={() => set(FILTROS_VAZIOS)}>
                {t("Limpar filtros")}
              </button>
            </div>
          )}
          <details className="text-xs md:hidden">
            <summary className="cursor-pointer select-none text-muted">{t("Filtros")}</summary>
            <div className="mt-3">{filtros}</div>
          </details>
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[15rem_minmax(0,1fr)_minmax(0,1fr)]">
          <aside aria-label={t("Filtros")} className="scroll-thin hidden min-h-0 overflow-y-auto border-r border-border p-4 md:block">
            {filtros}
          </aside>
          <section aria-label={t("Resultados")} className={`min-h-0 overflow-y-auto ${item ? "hidden md:block" : ""}`}>
            <p role="status" className="px-4 pt-3 text-xs text-muted">
              {cat === null ? "" : result.length === 1 ? t("1 dataset") : t("{n} datasets", { n: nf.format(result.length) })}
            </p>
            {dica && (
              <p className="px-4 pt-2 text-sm">
                {t("Nada com esses filtros.")}{" "}
                <button type="button" className="text-accent underline" onClick={() => set(dica.chave === "docs" ? { docs: true, aposentados: true } : remove(f, dica.chave))}>
                  {t("Remover \"{filtro}\"", { filtro: dica.label })}
                </button>{" "}
                {t("devolve {n}.", { n: nf.format(dica.sobram) })}
              </p>
            )}
            {perto.length > 0 && (
              <div className="px-4 pt-2 text-sm">
                <p className="text-muted">{t("Nenhum dataset casa todos os termos. Os mais próximos:")}</p>
                <ul className="mt-1 space-y-0.5">
                  {perto.map((i) => (
                    <li key={i.id}>
                      <button type="button" className="text-left text-accent underline" onClick={() => setOpen(i.id)}>
                        {i.t}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ul className="divide-y divide-border">
              {result.slice(0, limit).map((i) => {
                // Um arquivo só na camada Study: entra direto da lista; com vários, a ficha mostra cada um.
                const unico = i.s?.length === 1 ? fichas.find((x) => x.name === i.s![0].n) : undefined;
                const noEstudo = unico ? selected.includes(unico.name) : false;
                return (
                  <li key={i.id} className={`flex items-start gap-2 pr-3 hover:bg-panel ${open === i.id ? "bg-panel" : ""}`}>
                    <button type="button" aria-current={open === i.id} className="min-w-0 flex-1 px-4 py-2.5 text-left" onClick={() => setOpen(i.id)}>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium leading-snug">{i.t}</span>
                        {i.s?.length ? <Badge strong>{t("pronto para cruzar")}</Badge> : null}
                        {temMapa(i) && <Badge>{t("mapa")}</Badge>}
                        {i.c !== "Table" && i.c !== "Map" && <Badge>{TIPO_PT[i.c] ? t(TIPO_PT[i.c]) : i.c}</Badge>}
                        {i.ret && <Badge>{t("aposentado")}</Badge>}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted">
                        {i.o || t("órgão não informado")} · {FREQ_PT[i.f] ? t(FREQ_PT[i.f]) : i.f || t("frequência não informada")} · {t("atualizado em {data}", { data: dataBR(i.u) })}
                        {pedidos[i.id] ? ` · ${pedidos[i.id] === 1 ? t("1 pedido de inclusão") : t("{n} pedidos de inclusão", { n: pedidos[i.id] })}` : ""}
                      </span>
                    </button>
                    {unico && (
                      <button
                        type="button"
                        disabled={noEstudo || full}
                        aria-label={noEstudo ? t("{fonte} já está no estudo", { fonte: i.t }) : t("Adicionar {fonte} ao estudo", { fonte: i.t })}
                        title={full && !noEstudo ? t("O estudo já tem 5 fontes: tire uma para trocar.") : undefined}
                        className={`mt-2.5 flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs ${noEstudo ? "text-muted" : "border border-accent text-accent hover:bg-accent hover:text-white disabled:border-border disabled:text-muted disabled:hover:bg-transparent"}`}
                        onClick={() => setFontes([...selected, unico.name])}
                      >
                        {noEstudo ? t("No estudo") : t("Adicionar")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {result.length > limit && (
              <div className="p-4">
                <button type="button" className="h-8 w-full rounded-md border border-border text-xs hover:border-muted" onClick={() => setLimit((l) => l + PAGE)}>
                  {t("Mostrar mais ({n} restantes)", { n: nf.format(result.length - limit) })}
                </button>
              </div>
            )}
          </section>
          <section aria-label={t("Ficha do dataset")} className={`min-h-0 overflow-y-auto border-l border-border ${item ? "" : "hidden md:block"}`}>
            {item ? (
              <FichaCatalogo item={item} fichas={fichas} selected={selected} pedidos={pedidos[item.id] ?? 0} onBack={() => setOpen(null)} onPedido={(id) => setPedidos((p) => ({ ...p, [id]: (p[id] ?? 0) + 1 }))} />
            ) : (
              <p className="p-6 text-sm leading-relaxed text-muted">
                {t("Escolha um dataset para ver a ficha. Os marcados \"pronto para cruzar\" já têm os eixos comuns (célula H3, ward e período) e entram no estudo; os demais podem ser pedidos para a próxima ingestão.")}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Badge({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return <span className={`rounded px-1.5 py-px text-[10px] uppercase tracking-wide ${strong ? "bg-accent/20 text-foreground" : "bg-panel text-muted"}`}>{children}</span>;
}

function periodo(p: [string | null, string | null], t: T): string {
  if (!p[0] && !p[1]) return t("sem data");
  return t("{de} a {ate}", { de: p[0]?.slice(0, 7) ?? "?", ate: p[1]?.slice(0, 7) ?? "?" });
}

function FichaCatalogo({ item, fichas, selected, pedidos, onBack, onPedido }: { item: CatItem; fichas: Ficha[]; selected: string[]; pedidos: number; onBack: () => void; onPedido: (id: string) => void }) {
  const { t, locale } = useI18n();
  const nf = { format: (x: number) => x.toLocaleString(locale) };
  const dataBR = (d: string | null) => dataL(d, locale, t);
  const meus = useMeusPedidos();
  const [estado, setEstado] = useState<{ id: string; msg: string } | null>(null);
  const full = selected.length >= MAX_FONTES;
  const pedido = meus.includes(item.id);
  const total = registros(item);

  const pedir = async () => {
    setEstado({ id: item.id, msg: t("Registrando...") });
    try {
      const r = await fetch("/api/pedidos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dataset: item.id }) });
      const j = (await r.json()) as { ok: boolean; error?: string };
      if (!j.ok) throw new Error(j.error ?? t("Não foi possível registrar."));
      guardaPedido(item.id);
      onPedido(item.id);
      setEstado({ id: item.id, msg: t("Pedido registrado. A fila orienta as próximas ingestões do lakehouse.") });
    } catch (e) {
      setEstado({ id: item.id, msg: e instanceof Error ? e.message : t("Não foi possível registrar.") });
    }
  };

  return (
    <article className="space-y-3 p-4 text-sm">
      <button type="button" className="text-xs text-muted underline md:hidden" onClick={onBack}>
        {t("Voltar aos resultados")}
      </button>
      <header>
        <h3 className="text-base font-semibold leading-snug">{item.t}</h3>
        <p className="mt-1 text-xs text-muted">
          {[...item.tp.map((x) => (TEMA_PT[x] ? t(TEMA_PT[x]) : x)), TIPO_PT[item.c] ? t(TIPO_PT[item.c]) : item.c].join(" · ")}
        </p>
      </header>
      {item.x && <p className="leading-relaxed">{item.x}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">{t("Órgão")}</dt>
        <dd>{item.o || t("não informado")}</dd>
        <dt className="text-muted">{t("Frequência de atualização")}</dt>
        <dd>{FREQ_PT[item.f] ? t(FREQ_PT[item.f]) : item.f || t("não informada")}</dd>
        <dt className="text-muted">{t("Atualizado em")}</dt>
        <dd>
          {dataBR(item.u)} <span className="text-muted">{t("(quando o portal recebeu dados novos)")}</span>
        </dd>
        <dt className="text-muted">{t("Cobre")}</dt>
        <dd>{item.s?.length ? t("{periodo} (período dos registros)", { periodo: periodo([item.s.map((s) => s.p[0]).filter(Boolean).sort()[0] ?? null, item.s.map((s) => s.p[1]).filter(Boolean).sort().at(-1) ?? null], t) }) : t("medido só nos datasets prontos")}</dd>
        {total !== null && (
          <>
            <dt className="text-muted">{t("Registros")}</dt>
            <dd>{nf.format(total)}</dd>
          </>
        )}
        <dt className="text-muted">{t("Formatos")}</dt>
        <dd>{item.fm.join(", ") || t("não informados")}</dd>
        {item.ret && (
          <>
            <dt className="text-muted">{t("Situação")}</dt>
            <dd>{t("aposentado pelo portal")}</dd>
          </>
        )}
      </dl>
      {item.lim && (
        <details open>
          <summary className="cursor-pointer text-xs font-medium">{t("Limitações declaradas pela prefeitura")}</summary>
          <p className="mt-1 text-xs leading-relaxed text-muted">{item.lim}</p>
        </details>
      )}
      {item.tg.length > 0 && <p className="text-[11px] text-muted">{t("Etiquetas:")} {item.tg.join(", ")}</p>}

      {item.s?.length ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="text-xs font-medium">
            {item.s.length === 1 ? t("Pronto para cruzar: 1 arquivo na camada Study, com célula H3, ward e período") : t("Pronto para cruzar: {n} arquivos na camada Study, com célula H3, ward e período", { n: item.s.length })}
          </p>
          <ul className="space-y-2">
            {item.s.map((s) => {
              const ficha = fichas.find((x) => x.name === s.n);
              const in_ = selected.includes(s.n);
              return (
                <li key={s.n} className="flex items-start justify-between gap-2 text-xs">
                  <span>
                    <span className="block">{ficha?.title ?? s.t}</span>
                    <span className="text-muted">
                      {s.r !== null ? `${t("{n} registros", { n: nf.format(s.r) })} · ` : ""}
                      {periodo(s.p, t)}
                      {s.w !== null ? ` · ${t("{pct}% com ward", { pct: Math.round(s.w * 1000) / 10 })}` : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={in_ || full || !ficha}
                    title={!ficha ? t("Ainda não carregada pelo app.") : full && !in_ ? t("O estudo já tem 5 fontes: tire uma para trocar.") : undefined}
                    className="h-7 shrink-0 rounded-md bg-accent px-2 text-white disabled:bg-panel disabled:text-muted"
                    onClick={() => setFontes([...selected, s.n])}
                  >
                    {in_ ? t("No estudo") : t("Adicionar ao estudo")}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-border p-3 text-xs">
          <p>
            {t("Ainda não está na plataforma: falta ingerir e calcular os eixos comuns.")}
            {pedidos ? ` ${pedidos === 1 ? t("1 pedido de inclusão até agora.") : t("{n} pedidos de inclusão até agora.", { n: pedidos })}` : ""}
          </p>
          <button type="button" disabled={pedido || estado?.msg === t("Registrando...")} className="h-7 rounded-md border border-border px-2.5 hover:border-muted disabled:opacity-60" onClick={pedir}>
            {pedido ? t("Você já pediu este dataset") : t("Pedir inclusão")}
          </button>
          {estado?.id === item.id && <p role="status" className="text-muted">{estado.msg}</p>}
        </div>
      )}
      <a href={`https://open.toronto.ca/dataset/${item.id}/`} target="_blank" rel="noopener noreferrer" className="inline-block text-xs text-accent underline">
        {t("Ver no portal de dados abertos")}
      </a>
    </article>
  );
}
