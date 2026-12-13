"use client";

import { useEffect, useState } from "react";

import type { Kind, TableSpec } from "@/lib/queries/tabela";

export type ColunaMeta = {
  name: string;
  type: string;
  kind: Kind;
  description: string | null;
  /** "catalogo": manifesto revisado; "portal": nota do portal de dados abertos, em inglês */
  descriptionSource?: "catalogo" | "portal" | null;
  unit: string | null;
  caveat: string | null;
  values: Record<string, string> | null;
  coverage: number | null;
};

type Perfil = {
  kind: Kind;
  stats: Record<string, number | string | null>;
  top: { valor: string; n: number }[] | null;
  histograma: { de: number; ate: number; n: number }[] | null;
};

const KIND_LABEL: Record<Kind, string> = { text: "texto", num: "número", date: "data", bool: "sim/não", h3: "célula H3" };
const NUM = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const n = (v: unknown) => (v === null || v === undefined || v === "" ? "–" : typeof v === "number" || /^-?\d+(\.\d+)?$/.test(String(v)) ? NUM.format(Number(v)) : String(v));
const pct = (a: number, b: number) => (b > 0 ? `${NUM.format((a / b) * 100)}%` : "–");

/** Explicação de uma coluna: dicionário do catálogo e perfil medido sob o filtro atual. */
export function ColunaInfo({ col, spec, onFilter, onCount, onClose }: { col: ColunaMeta; spec: TableSpec; onFilter: (value: string) => void; onCount: () => void; onClose: () => void }) {
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const key = JSON.stringify({ ...spec, offset: 0, sort: undefined, columns: undefined });

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/tabela", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: JSON.parse(key), perfil: col.name }), signal: ctrl.signal })
      .then((r) => r.json())
      .then((j: { ok: boolean; perfil?: Perfil; error?: string }) => {
        if (j.ok && j.perfil) setPerfil(j.perfil);
        else setErro(j.error ?? "Perfil indisponível.");
      })
      .catch((e: unknown) => {
        if ((e as Error).name !== "AbortError") setErro("Perfil indisponível.");
      });
    return () => ctrl.abort();
  }, [key, col.name]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const s = perfil?.stats ?? {};
  const linhas = Number(s.linhas ?? 0);
  const preenchidas = Number(s.preenchidas ?? 0);
  const maxBin = Math.max(1, ...(perfil?.histograma ?? []).map((b) => b.n));

  return (
    <div role="dialog" aria-label={`Sobre a coluna ${col.name}`} className="w-80 space-y-2 rounded-lg border border-border bg-background p-3 text-xs shadow-xl">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-mono text-sm font-medium text-foreground">{col.name}</p>
          <p className="text-muted">
            {KIND_LABEL[col.kind]} · {col.type}
            {col.unit ? ` · ${col.unit}` : ""}
          </p>
        </div>
        <button type="button" aria-label="Fechar" className="h-6 w-6 rounded text-muted hover:text-foreground" onClick={onClose}>
          ×
        </button>
      </div>
      <p className="leading-relaxed text-foreground">
        {col.description ?? <span className="text-muted">Sem descrição: nem o catálogo nem o portal de dados abertos documentam esta coluna.</span>}
        {col.descriptionSource === "portal" && <span className="mt-0.5 block text-[11px] text-muted">Nota do portal de dados abertos (em inglês), sem revisão.</span>}
      </p>
      {col.caveat && <p className="rounded bg-panel px-2 py-1 leading-relaxed">Atenção: {col.caveat}</p>}
      {col.values && (
        <details>
          <summary className="cursor-pointer text-muted">Códigos e significados</summary>
          <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-2 gap-y-0.5">
            {Object.entries(col.values)
              .slice(0, 30)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="font-mono">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </dl>
        </details>
      )}

      <div className="border-t border-border pt-2">
        <p className="mb-1 text-[11px] uppercase tracking-wide text-muted">Perfil sob o filtro atual</p>
        {!perfil && !erro && <p className="text-muted">Medindo...</p>}
        {erro && <p className="text-muted">{erro}</p>}
        {perfil && (
          <div className="space-y-2">
            <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 tabular-nums">
              <dt className="text-muted">Preenchidas</dt>
              <dd>
                {n(preenchidas)} de {n(linhas)} ({pct(preenchidas, linhas)})
              </dd>
              <dt className="text-muted">Valores distintos</dt>
              <dd>cerca de {n(s.distintos)}</dd>
              {perfil.kind === "num" && (
                <>
                  <dt className="text-muted">Mínimo e máximo</dt>
                  <dd>
                    {n(s.min)} a {n(s.max)}
                  </dd>
                  <dt className="text-muted">Quartis</dt>
                  <dd>
                    {n(s.q1)} · <strong>{n(s.mediana)}</strong> · {n(s.q3)}
                  </dd>
                  <dt className="text-muted">Média</dt>
                  <dd>{n(s.media)}</dd>
                </>
              )}
              {perfil.kind === "date" && (
                <>
                  <dt className="text-muted">Período</dt>
                  <dd>
                    {String(s.min ?? "–").slice(0, 10)} a {String(s.max ?? "–").slice(0, 10)}
                  </dd>
                </>
              )}
              {perfil.kind === "text" && (
                <>
                  <dt className="text-muted">Tamanho do texto</dt>
                  <dd>
                    {n(s.min_len)} a {n(s.max_len)} caracteres
                  </dd>
                </>
              )}
            </dl>
            {perfil.histograma && (
              <div aria-label="Distribuição em faixas iguais" role="img" className="flex h-12 items-end gap-0.5">
                {perfil.histograma.map((b, i) => (
                  <div key={i} title={`${n(b.de)} a ${n(b.ate)}: ${n(b.n)}`} className="flex-1 rounded-t-sm bg-accent/70" style={{ height: `${Math.max(b.n > 0 ? 4 : 0, (b.n / maxBin) * 100)}%` }} />
                ))}
              </div>
            )}
            {perfil.top && perfil.top.length > 0 && (
              <div>
                <p className="mb-1 text-muted">Mais comuns (clique para filtrar)</p>
                <ul className="space-y-0.5">
                  {perfil.top.map((t) => (
                    <li key={t.valor}>
                      <button type="button" className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-panel" onClick={() => onFilter(t.valor)}>
                        <span className="min-w-0 flex-1 truncate" title={t.valor}>
                          {col.values?.[t.valor] ? `${t.valor} (${col.values[t.valor]})` : t.valor}
                        </span>
                        <span className="tabular-nums text-muted">
                          {n(t.n)} · {pct(t.n, linhas)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
      <button type="button" className="h-7 w-full rounded-md border border-border px-2 text-left hover:border-muted" onClick={onCount}>
        Contar registros por esta coluna (vira artefato)
      </button>
      {col.coverage !== null && <p className="text-[11px] text-muted">Na ingestão, {pct(col.coverage, 1)} dos registros da fonte tinham esta coluna preenchida.</p>}
    </div>
  );
}
