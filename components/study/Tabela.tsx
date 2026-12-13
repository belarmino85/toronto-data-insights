"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { Ficha } from "@/lib/chat/fontes";
import type { Recorte } from "@/lib/chat/recorte";
import type { NotebookEntry } from "@/lib/notebook";
import { CSV_ROWS, MAX_SORT, PAGE_SIZE, ROW_KEY, TEXT_CUT, countConds, descreveFiltro, type Group, type SortKey, type TableSpec } from "@/lib/queries/tabela";
import { filtersFromTable, type Artifact } from "@/lib/study/artifact";
import { colunasComLimites, estilo, parseRegras, type Limites, type Regra } from "@/lib/study/formatacao";

import { ColunaInfo, type ColunaMeta } from "./ColunaInfo";
import { FiltroAvancado, limpaGrupo, novaCondicao } from "./FiltroAvancado";
import { FormatacaoPainel } from "./FormatacaoPainel";
import { RegistroFicha } from "./RegistroFicha";
import { pinEntry, recorteFromSearch, setPanel, setRecorte, upsertArtifact } from "./stores";

type Fonte = {
  name: string;
  title: string;
  description: string;
  origin: "curated" | "study";
  rowCount: number;
  tMin: string | null;
  tMax: string | null;
  located: boolean;
  spatialCoverage: number | null;
  temporalCoverage: number | null;
  refresh: string | null;
  notes: string[];
  axes: boolean;
  hidden: string[];
};

type Resposta = {
  fonte: Fonte;
  colunas: ColunaMeta[];
  visiveis: string[];
  linhas: Record<string, unknown>[];
  total: number;
  offset: number;
  ms: number;
  sql: string;
  params: (string | number)[];
};

/** Vista guardada por fonte: colunas, filtro, ordenação, formatação e se segue o recorte do topo. */
type Vista = { columns?: string[]; where?: Group; sort?: SortKey[]; follow: boolean; formatos?: Regra[] };

const VIEWS_KEY = "tdi-tabela";
const EMPTY: Group = { join: "and", items: [] };
const NUM = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
const RAW_NUM = /(^|_)(id|year|ano|code|codigo|ward|number|num|no)(_|$)|_id$/i;

function readViews(): Record<string, Vista> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(VIEWS_KEY) ?? "{}");
    if (!v || typeof v !== "object") return {};
    const out: Record<string, Vista> = {};
    for (const [k, x] of Object.entries(v as Record<string, Vista>)) out[k] = { ...x, formatos: parseRegras(x?.formatos) };
    return out;
  } catch {
    return {};
  }
}

function writeView(name: string, v: Vista) {
  try {
    localStorage.setItem(VIEWS_KEY, JSON.stringify({ ...readViews(), [name]: v }));
  } catch {
    // sem localStorage: a vista vale só nesta visita
  }
}

function cell(v: unknown, c: ColunaMeta): string {
  if (v === null || v === undefined) return "";
  if (c.kind === "num" && !RAW_NUM.test(c.name)) {
    const x = typeof v === "number" ? v : Number(v);
    if (Number.isFinite(x)) return NUM.format(x);
  }
  if (c.kind === "bool") return v === true || v === "true" ? "sim" : v === false || v === "false" ? "não" : String(v);
  if (c.kind === "date") return String(v).replace(/ 00:00:00$/, "");
  return String(v);
}

const btn = "h-7 rounded-md border border-border px-2 text-xs hover:border-muted disabled:opacity-50";

/** Identificador e hora de um item novo (chamados só em cliques, nunca na renderização). */
const novoId = (prefixo: string) => `${prefixo}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const agora = () => new Date();

type Props = { fichas: Ficha[]; selected: string[]; recorte: Recorte; wardName: (w: string) => string | null; onNotice: (t: string) => void };

/** Aba Dados: registros de uma fonte do estudo, com filtro avançado, ordenação, colunas e perfil de cada coluna. */
export function Tabela({ fichas, selected, recorte, wardName, onNotice }: Props) {
  const pool = useMemo(() => (selected.length ? fichas.filter((f) => selected.includes(f.name)) : fichas.filter((f) => f.origin !== "study")), [fichas, selected]);
  const [dataset, setDataset] = useState<string>("");
  const ds = pool.some((f) => f.name === dataset) ? dataset : (pool[0]?.name ?? "");

  const [vista, setVista] = useState<Vista>({ follow: true });
  const [loadedFor, setLoadedFor] = useState("");
  const [draft, setDraft] = useState<Group>(EMPTY);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  /** ficha da última resposta (com ou sem erro): carregando enquanto difere da ficha atual */
  const [doneKey, setDoneKey] = useState("");
  const [painel, setPainel] = useState<"" | "filtro" | "colunas" | "sql" | "fonte" | "formato">("");
  /** chave da linha com a ficha aberta */
  const [aberto, setAberto] = useState<string | null>(null);
  /** limites (perfil) das colunas com escala, barra ou divergente, por filtro */
  const [limites, setLimites] = useState<{ key: string; map: Record<string, Limites> }>({ key: "", map: {} });
  const [info, setInfo] = useState<string | null>(null);
  const [exportando, setExportando] = useState(false);

  // troca de fonte: carrega a vista guardada dela
  if (ds && loadedFor !== ds) {
    const v = readViews()[ds] ?? { follow: true };
    setLoadedFor(ds);
    setVista(v);
    setDraft(v.where ?? EMPTY);
    setOffset(0);
    setData(null);
    setInfo(null);
    setAberto(null);
  }

  const temRecorte = Boolean(recorte.ward || recorte.from || recorte.to);
  const spec: TableSpec | null = useMemo(() => {
    if (!ds) return null;
    const s: TableSpec = { dataset: ds, offset, limit: PAGE_SIZE };
    if (vista.columns?.length) s.columns = vista.columns;
    if (vista.where?.items.length) s.where = vista.where;
    if (vista.sort?.length) s.sort = vista.sort;
    if (vista.follow && temRecorte) Object.assign(s, recorte.ward ? { ward: recorte.ward } : {}, recorte.from ? { from: recorte.from } : {}, recorte.to ? { to: recorte.to } : {});
    return s;
  }, [ds, offset, vista, recorte, temRecorte]);
  const specKey = JSON.stringify(spec);
  const carregando = Boolean(spec) && doneKey !== specKey;
  const regras = useMemo(() => vista.formatos ?? [], [vista.formatos]);
  // limites dependem do filtro e do recorte, não da página, da ordenação ou das colunas visíveis
  const filtroKey = spec ? JSON.stringify({ ...spec, offset: 0, sort: undefined, columns: undefined }) : "";
  const precisa = colunasComLimites(regras).join(",");

  useEffect(() => {
    if (!filtroKey || !precisa) return;
    const ctrl = new AbortController();
    const key = `${filtroKey}|${precisa}`;
    Promise.all(
      precisa.split(",").map((column) =>
        fetch("/api/tabela", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: JSON.parse(filtroKey), perfil: column }), signal: ctrl.signal })
          .then((r) => r.json())
          .then((j: { ok: boolean; perfil?: { stats: Record<string, unknown> } }) => {
            const st = j.perfil?.stats ?? {};
            const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
            return [column, { min: n(st.min), max: n(st.max), mediana: n(st.mediana), media: n(st.media) }] as const;
          }),
      ),
    )
      .then((pairs) => setLimites({ key, map: Object.fromEntries(pairs) }))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [filtroKey, precisa]);
  const lim = limites.key === `${filtroKey}|${precisa}` ? limites.map : {};
  useEffect(() => {
    if (!spec) return;
    const ctrl = new AbortController();
    fetch("/api/tabela", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec }), signal: ctrl.signal })
      .then((r) => r.json())
      .then((j: { ok: boolean; error?: string } & Partial<Resposta>) => {
        if (j.ok) {
          setData(j as Resposta);
          setErro(null);
        } else setErro(j.error ?? "Não foi possível ler a fonte.");
        setDoneKey(specKey);
      })
      .catch((e: unknown) => {
        if ((e as Error).name === "AbortError") return;
        setErro("Não foi possível ler a fonte.");
        setDoneKey(specKey);
      });
    return () => ctrl.abort();
    // specKey resume a ficha inteira
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey]);

  const update = useCallback(
    (change: Partial<Vista>) => {
      const next = { ...vista, ...change };
      setVista(next);
      setOffset(0);
      writeView(ds, next);
    },
    [vista, ds],
  );

  const colunas = data?.colunas ?? [];
  const visiveis = data ? data.visiveis.map((n) => colunas.find((c) => c.name === n)!).filter(Boolean) : [];
  const nConds = countConds(vista.where);
  const dirty = JSON.stringify(limpaGrupo(draft)) !== JSON.stringify(vista.where ?? EMPTY);

  // clique: ordena só por esta coluna (crescente, decrescente, sem ordem); Shift+clique soma ou alterna na lista
  const sortBy = (name: string, add: boolean) => {
    const cur = vista.sort ?? [];
    const i = cur.findIndex((s) => s.column === name);
    const cycle = (s: SortKey | undefined): SortKey | null => (!s ? { column: name } : !s.desc ? { column: name, desc: true } : null);
    let next: SortKey[];
    if (add) {
      const c = cycle(cur[i]);
      next = i < 0 ? [...cur, c!].slice(0, MAX_SORT) : c ? cur.map((s, j) => (j === i ? c : s)) : cur.filter((_, j) => j !== i);
    } else {
      const c = cycle(cur.length === 1 && i === 0 ? cur[0] : undefined);
      next = c ? [c] : [];
    }
    update({ sort: next });
  };

  const addFilter = (column: string, value: string) => {
    const base = vista.where ?? EMPTY;
    const where: Group = { join: base.join, items: [...base.items, { column, op: "eq", value }] };
    if (base.join === "or" && base.items.length) {
      update({ where: { join: "and", items: [base, { column, op: "eq", value }] } });
      setDraft({ join: "and", items: [base, { column, op: "eq", value }] });
    } else {
      update({ where });
      setDraft(where);
    }
    setInfo(null);
  };

  /** Contar por uma coluna vira um artefato agrupado, com o mesmo filtro (quando cabe na consulta estruturada). */
  const contar = (column: string) => {
    const found = filtersFromTable(vista.where);
    if (found === null) {
      onNotice("Este filtro usa OU, \"maior que\" estrito, \"vazio\" ou exclusões que a contagem não reproduz igual. Simplifique o filtro (condições com E) para contar por coluna.");
      return;
    }
    const filters = found ?? [];
    const titulo = fichas.find((f) => f.name === ds)?.title ?? ds;
    const a: Artifact = {
      id: novoId("art"),
      title: `Registros por ${column} · ${titulo}${filters.length ? " (filtrado)" : ""}`.slice(0, 160),
      spec: { dataset: ds, measures: [{ op: "count" }], group_by: [column], ...(filters.length ? { filters } : {}), limit: 50 },
      form: "auto",
      followRecorte: vista.follow,
      createdAt: agora().toISOString(),
    };
    if (!upsertArtifact(a)) onNotice("O navegador recusou guardar o artefato (espaço cheio).");
    setInfo(null);
    setPanel({ tab: "artefatos", active: a.id });
  };

  /** A página atual vira um retrato no caderno (e, portanto, no relatório). */
  const fixar = () => {
    if (!data) return;
    const cols = data.visiveis.map((n) => colunas.find((c) => c.name === n)!).filter(Boolean);
    const filtro = descreveFiltro(vista.where);
    const ordem = (vista.sort ?? []).map((s) => `${s.column} ${s.desc ? "decrescente" : "crescente"}`).join(", ");
    const e: NotebookEntry = {
      id: novoId("tab"),
      at: agora().toLocaleString("pt-BR"),
      question: "",
      recorte: vista.follow && temRecorte ? recorteTexto : "toda a cidade, todo o período",
      tool: "tabela",
      title: `${data.fonte.title}: registros${filtro ? " filtrados" : ""}`,
      source: data.fonte.title,
      columns: cols.map((c) => c.name),
      rows: data.linhas.map((r) => cols.map((c) => {
        const v = r[c.name];
        return v === null || v === undefined ? null : typeof v === "number" ? v : String(v);
      })),
      totalRows: data.total,
      caveats: [
        `Retrato das linhas ${(data.offset + 1).toLocaleString("pt-BR")} a ${fim.toLocaleString("pt-BR")} de ${data.total.toLocaleString("pt-BR")} que atendem à vista.`,
        ...(filtro ? [`Filtro: ${filtro}.`] : []),
        ...(ordem ? [`Ordem: ${ordem}.`] : []),
        `Textos longos cortados em ${TEXT_CUT} caracteres.`,
      ],
      sql: data.sql,
    };
    onNotice(pinEntry(e) ? "Vista fixada no caderno." : "O navegador recusou guardar no caderno (espaço cheio).");
  };

  const exportCsv = async () => {
    if (!spec) return;
    setExportando(true);
    try {
      const r = await fetch("/api/tabela", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: { ...spec, offset: 0 }, csv: true }) });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        onNotice(j.error ?? "Não foi possível exportar.");
        return;
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${ds}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (r.headers.get("x-truncado") === "1") onNotice(`CSV com as primeiras ${CSV_ROWS.toLocaleString("pt-BR")} linhas do filtro. Filtre mais para exportar o restante.`);
    } finally {
      setExportando(false);
    }
  };

  if (!pool.length) {
    return <p className="p-4 text-sm text-muted">Escolha fontes na barra do topo para ver os registros.</p>;
  }

  const recorteTexto = [recorte.ward ? `ward ${recorte.ward}${wardName(recorte.ward) ? ` ${wardName(recorte.ward)}` : ""}` : "", recorte.from || recorte.to ? `${recorte.from ?? "início"} a ${recorte.to ?? "hoje"}` : ""].filter(Boolean).join(" · ");
  const fonte = data?.fonte;
  const fim = data ? Math.min(data.offset + data.linhas.length, data.total) : 0;

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <label className="flex items-center gap-1.5 text-xs text-muted">
          Fonte
          <select className="h-7 max-w-56 rounded border border-border bg-background px-1.5 text-xs text-foreground" value={ds} onChange={(e) => setDataset(e.target.value)}>
            {pool.map((f) => (
              <option key={f.name} value={f.name}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={btn} aria-expanded={painel === "fonte"} onClick={() => setPainel(painel === "fonte" ? "" : "fonte")} title="Sobre a fonte">
          i
        </button>
        <button type="button" className={`${btn} ${nConds ? "border-accent text-foreground" : ""}`} aria-expanded={painel === "filtro"} onClick={() => setPainel(painel === "filtro" ? "" : "filtro")} disabled={!colunas.length}>
          Filtro avançado{nConds ? ` (${nConds})` : ""}
        </button>
        <button type="button" className={btn} aria-expanded={painel === "colunas"} onClick={() => setPainel(painel === "colunas" ? "" : "colunas")} disabled={!colunas.length}>
          Colunas {data ? `${data.visiveis.length}/${colunas.length}` : ""}
        </button>
        <button type="button" className={btn} onClick={exportCsv} disabled={!data || exportando || data.total === 0} title={`Até ${CSV_ROWS.toLocaleString("pt-BR")} linhas, com o filtro e a ordenação atuais`}>
          {exportando ? "Exportando..." : "CSV"}
        </button>
        <button type="button" className={`${btn} ${regras.length ? "border-accent text-foreground" : ""}`} aria-expanded={painel === "formato"} onClick={() => setPainel(painel === "formato" ? "" : "formato")} disabled={!colunas.length}>
          Formatação{regras.length ? ` (${regras.length})` : ""}
        </button>
        <button type="button" className={btn} onClick={fixar} disabled={!data || data.total === 0} title="Guarda a página atual, com o filtro e a ordem, no caderno e no relatório">
          Fixar no caderno
        </button>
        <button type="button" className={btn} aria-expanded={painel === "sql"} onClick={() => setPainel(painel === "sql" ? "" : "sql")} disabled={!data}>
          Ver consulta
        </button>
        {temRecorte && (
          <label className="flex items-center gap-1.5 text-xs text-muted" title={fonte && !fonte.axes ? "Esta fonte não está nos eixos comuns" : undefined}>
            <input type="checkbox" checked={vista.follow} onChange={(e) => update({ follow: e.target.checked })} />
            Recorte do topo ({recorteTexto})
          </label>
        )}
      </div>

      {painel === "fonte" && fonte && (
        <div className="space-y-1.5 border-b border-border bg-panel/40 px-3 py-3 text-xs leading-relaxed">
          <p className="font-medium text-foreground">{fonte.title}</p>
          {fonte.description && <p>{fonte.description}</p>}
          <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-muted">
            <dt>Registros</dt>
            <dd className="text-foreground">{fonte.rowCount.toLocaleString("pt-BR")}</dd>
            <dt>Período</dt>
            <dd className="text-foreground">{fonte.tMin ? `${fonte.tMin.slice(0, 10)} a ${(fonte.tMax ?? "").slice(0, 10)}` : "sem data de evento"}</dd>
            <dt>Localização</dt>
            <dd className="text-foreground">{fonte.located ? `sim${fonte.spatialCoverage !== null ? `, ${NUM.format(fonte.spatialCoverage * 100)}% dos registros` : ""}` : "não"}</dd>
            <dt>Origem</dt>
            <dd className="text-foreground">{fonte.origin === "study" ? "automática (camada Study do lakehouse)" : "curada (manifesto revisado)"}</dd>
            {fonte.refresh && (
              <>
                <dt>Atualização</dt>
                <dd className="text-foreground">{fonte.refresh}</dd>
              </>
            )}
          </dl>
          {fonte.notes.length > 0 && (
            <ul className="list-disc pl-4">
              {fonte.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <p className="text-muted">
            Colunas pessoais nunca são carregadas.{fonte.hidden.length ? ` Fora da grade por serem geometria ou tipo composto: ${fonte.hidden.join(", ")}.` : ""} Textos longos aparecem cortados em {TEXT_CUT} caracteres; o CSV traz o texto inteiro.
          </p>
        </div>
      )}

      {painel === "filtro" && colunas.length > 0 && (
        <FiltroAvancado
          draft={draft.items.length ? draft : { join: draft.join, items: [novaCondicao(colunas)] }}
          cols={colunas}
          dirty={dirty}
          onChange={setDraft}
          onApply={() => {
            const where = limpaGrupo(draft);
            setDraft(where);
            update({ where: where.items.length ? where : undefined });
          }}
          onClear={() => {
            setDraft(EMPTY);
            update({ where: undefined });
          }}
        />
      )}

      {painel === "colunas" && data && (
        <div className="border-b border-border bg-panel/40 px-3 py-3 text-xs">
          <div className="mb-2 flex gap-2">
            <button type="button" className={btn} onClick={() => update({ columns: undefined })}>
              Todas
            </button>
            <span className="self-center text-muted">Marque para mostrar; as setas mudam a ordem.</span>
          </div>
          <ul className="grid max-h-56 grid-cols-1 gap-x-4 gap-y-0.5 overflow-y-auto sm:grid-cols-2">
            {[...data.visiveis, ...colunas.map((c) => c.name).filter((n) => !data.visiveis.includes(n))].map((name) => {
              const on = data.visiveis.includes(name);
              const i = data.visiveis.indexOf(name);
              const move = (d: number) => {
                const v = [...data.visiveis];
                [v[i], v[i + d]] = [v[i + d], v[i]];
                update({ columns: v });
              };
              return (
                <li key={name} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    id={`col-${name}`}
                    checked={on}
                    disabled={on && data.visiveis.length === 1}
                    onChange={() => update({ columns: on ? data.visiveis.filter((n) => n !== name) : [...data.visiveis, name] })}
                  />
                  <label htmlFor={`col-${name}`} className="min-w-0 flex-1 truncate font-mono">
                    {name}
                  </label>
                  {on && (
                    <>
                      <button type="button" aria-label={`Subir ${name}`} disabled={i === 0} className="h-5 w-5 rounded text-muted hover:text-foreground disabled:opacity-30" onClick={() => move(-1)}>
                        ↑
                      </button>
                      <button type="button" aria-label={`Descer ${name}`} disabled={i === data.visiveis.length - 1} className="h-5 w-5 rounded text-muted hover:text-foreground disabled:opacity-30" onClick={() => move(1)}>
                        ↓
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {painel === "formato" && colunas.length > 0 && <FormatacaoPainel regras={regras} cols={colunas} onChange={(formatos) => update({ formatos })} />}

      {painel === "sql" && data && (
        <div className="space-y-1 border-b border-border bg-panel/40 px-3 py-3 text-xs">
          <p className="text-muted">Consulta gerada a partir da vista (somente leitura). Valores entram como parâmetros, na ordem dos marcadores ?.</p>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-background p-2 font-mono text-[11px]">{data.sql}</pre>
          {data.params.length > 0 && <p className="font-mono text-[11px] text-muted">Parâmetros: {data.params.map((p) => JSON.stringify(p)).join(", ")}</p>}
        </div>
      )}

      {erro && (
        <p role="alert" className="border-b border-border px-3 py-2 text-xs text-red-600 dark:text-red-400">
          {erro}
        </p>
      )}

      <div className="relative min-h-0 flex-1 overflow-auto" aria-busy={carregando}>
        {!data && carregando && <p className="p-4 text-xs text-muted">Abrindo a fonte... Na primeira vez, uma fonte automática é baixada do lakehouse.</p>}
        {data && (
          <table className={`min-w-full border-separate border-spacing-0 text-xs ${carregando ? "opacity-60" : ""}`}>
            <thead className="sticky top-0 z-10 bg-background">
              <tr>
                <th scope="col" className="sticky left-0 z-10 border-b border-border bg-background px-2 py-1.5 text-right font-normal text-muted">
                  #
                </th>
                {visiveis.map((c) => {
                  const si = (vista.sort ?? []).findIndex((s) => s.column === c.name);
                  const s = si >= 0 ? vista.sort![si] : null;
                  return (
                    <th key={c.name} scope="col" aria-sort={s ? (s.desc ? "descending" : "ascending") : "none"} className={`relative whitespace-nowrap border-b border-border px-2 py-1.5 font-medium ${c.kind === "num" ? "text-right" : "text-left"}`}>
                      <span className="inline-flex items-center gap-1">
                        <button type="button" className="font-mono hover:text-accent" title="Clique para ordenar; Shift+clique soma uma ordenação" onClick={(e) => sortBy(c.name, e.shiftKey)}>
                          {c.name}
                          {s && (
                            <span className="ml-0.5 text-accent">
                              {s.desc ? "▼" : "▲"}
                              {(vista.sort ?? []).length > 1 ? si + 1 : ""}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Sobre a coluna ${c.name}`}
                          aria-expanded={info === c.name}
                          className={`inline-flex h-4 w-4 items-center justify-center rounded-full border text-[10px] leading-none ${c.description ? "border-accent/70 text-accent" : "border-border text-muted"} hover:bg-panel`}
                          onClick={() => setInfo(info === c.name ? null : c.name)}
                        >
                          i
                        </button>
                      </span>
                      {info === c.name && spec && (
                        <div className="absolute left-0 top-full z-20 mt-1 text-left font-normal">
                          <ColunaInfo col={c} spec={spec} onFilter={(v) => addFilter(c.name, v)} onCount={() => contar(c.name)} onClose={() => setInfo(null)} />
                        </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.linhas.map((r, i) => {
                const key = String(r[ROW_KEY] ?? "");
                return (
                  <tr key={data.offset + i} className={`cursor-pointer hover:bg-panel/60 ${aberto === key ? "bg-panel" : ""}`} onClick={() => key && setAberto(key)}>
                    <td className="sticky left-0 border-b border-border/60 bg-background px-0 py-0 text-right tabular-nums text-muted">
                      <button type="button" className="h-full w-full px-2 py-1 text-right hover:text-accent" aria-label={`Abrir a ficha do registro ${data.offset + i + 1}`} onClick={(e) => { e.stopPropagation(); if (key) setAberto(key); }}>
                        {data.offset + i + 1}
                      </button>
                    </td>
                    {visiveis.map((c) => {
                      const v = cell(r[c.name], c);
                      const st = regras.length ? estilo(regras, c.name, c.kind, r[c.name], lim[c.name]) : {};
                      const tip = [c.kind === "text" && v.length > 40 ? v : "", st.titulo ?? ""].filter(Boolean).join(" · ");
                      return (
                        <td
                          key={c.name}
                          title={tip || undefined}
                          style={st.background ? { backgroundColor: st.background } : undefined}
                          className={`relative max-w-72 truncate border-b border-border/60 px-2 py-1 ${c.kind === "num" ? "text-right tabular-nums" : ""} ${v === "" && !st.background ? "bg-panel/30" : ""}`}
                        >
                          {st.barra && <span aria-hidden="true" className="pointer-events-none absolute inset-y-1" style={{ left: `${st.barra.de}%`, width: `${Math.max(0.5, st.barra.ate - st.barra.de)}%`, backgroundColor: st.barra.cor }} />}
                          <span className="relative">{v}</span>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {data && data.total === 0 && <p className="p-4 text-xs text-muted">Nenhum registro atende ao filtro{vista.follow && temRecorte ? " e ao recorte do topo" : ""}.</p>}
      </div>

      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted">
          <span className="tabular-nums">
            {data.total ? `${(data.offset + 1).toLocaleString("pt-BR")} a ${fim.toLocaleString("pt-BR")} de ${data.total.toLocaleString("pt-BR")}` : "0"}
            {nConds || (vista.follow && temRecorte) ? ` filtrados, de ${data.fonte.rowCount.toLocaleString("pt-BR")}` : ""} · {data.ms} ms
          </span>
          <span className="flex items-center gap-1">
            <button type="button" className={btn} disabled={offset === 0 || carregando} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
              Anterior
            </button>
            <button type="button" className={btn} disabled={fim >= data.total || carregando} onClick={() => setOffset(offset + PAGE_SIZE)}>
              Próxima
            </button>
          </span>
        </div>
      )}

      {aberto && (
        <RegistroFicha
          dataset={ds}
          rowKey={aberto}
          colunas={colunas}
          wardAtual={recorte.ward}
          onWard={(ward) => setRecorte({ ...recorteFromSearch(window.location.search), ward })}
          onClose={() => setAberto(null)}
        />
      )}
    </div>
  );
}
