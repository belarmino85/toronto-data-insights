"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";

import type { Ficha } from "@/lib/chat/fontes";
import type { Recorte } from "@/lib/chat/recorte";

import { formatRate, formatValue as fv } from "../format";
import { useI18n } from "../i18n";
import { quantileBreaks, SEQUENTIAL } from "../tools/MapView";
import { setRecorte } from "./stores";

const MapView = dynamic(() => import("../tools/MapView"), {
  ssr: false,
  loading: () => <div className="h-80 w-full animate-pulse rounded-md bg-panel" />,
});

type Camada = { dataset: string; title: string; located: boolean; metric: string | null; rows: { ward: string; value: number; rate: number | null }[] };
type Normalize = "" | "area_km2" | "road_km" | "address_points";

let wardCells: Promise<Record<string, string[]>> | null = null;
function loadWardCells() {
  wardCells ??= fetch("/api/wards")
    .then((r) => r.json())
    .then((j: { wards?: Record<string, string[]> }) => j.wards ?? {});
  wardCells.catch(() => {
    wardCells = null;
  });
  return wardCells;
}

/**
 * Mapa do estudo: uma camada por fonte localizada, por ward, no período do recorte. Uma camada
 * pinta o mapa por vez (várias coropletas sobrepostas não se leem); clicar num ward troca a região
 * do recorte. A tabela ao lado é a alternativa acessível e também recorta.
 */
export function StudyMap({ fichas, selected, recorte, wards }: { fichas: Ficha[]; selected: string[]; recorte: Recorte; wards: { ward: string; name: string }[] }) {
  const { t, lang } = useI18n();
  const formatValue = (v: number) => fv(lang, v);
  const [normalize, setNormalize] = useState<Normalize>("");
  const [active, setActive] = useState<string | null>(null);
  const [state, setState] = useState<{ key: string; camadas: Camada[]; error: string | null } | null>(null);
  const [cellsByWard, setCellsByWard] = useState<Record<string, string[]> | null>(null);

  const located = selected.filter((n) => fichas.find((f) => f.name === n)?.strategy !== "none");
  const key = `${selected.join(",")}|${recorte.from ?? ""}|${recorte.to ?? ""}|${normalize}`;
  const loading = selected.length > 0 && state?.key !== key;

  useEffect(() => {
    loadWardCells().then(setCellsByWard, () => setCellsByWard({}));
  }, []);
  useEffect(() => {
    if (!selected.length) return;
    const ctrl = new AbortController();
    const q = new URLSearchParams({ fontes: selected.join(",") });
    if (recorte.from) q.set("de", recorte.from);
    if (recorte.to) q.set("ate", recorte.to);
    if (normalize) q.set("normalizar", normalize);
    fetch(`/api/estudo/camadas?${q}`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((j: { ok: boolean; camadas?: Camada[]; error?: string }) =>
        setState({ key, camadas: j.ok ? (j.camadas ?? []) : [], error: j.ok ? null : (j.error ?? t("Não foi possível montar o mapa.")) }),
      )
      .catch((e: Error) => {
        if (e.name !== "AbortError") setState({ key, camadas: [], error: t("Não foi possível montar o mapa.") });
      });
    return () => ctrl.abort();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const camadas = state?.key === key ? state.camadas : (state?.camadas ?? []);
  const layer = camadas.find((c) => c.dataset === active && c.located) ?? camadas.find((c) => c.located) ?? null;
  const valueOf = (r: Camada["rows"][number]) => (normalize ? r.rate : r.value);
  const wardOfCell = useMemo(() => {
    const m = new Map<string, string>();
    for (const [w, cells] of Object.entries(cellsByWard ?? {})) for (const c of cells) m.set(c, w);
    return m;
  }, [cellsByWard]);
  const cells = useMemo(() => {
    const out: { cell: string; value: number }[] = [];
    for (const r of layer?.rows ?? []) {
      const v = valueOf(r);
      if (v === null || !Number.isFinite(v)) continue;
      for (const cell of cellsByWard?.[r.ward] ?? []) out.push({ cell, value: v });
    }
    return out;
  }, [layer, cellsByWard, normalize]); // eslint-disable-line react-hooks/exhaustive-deps
  const breaks = useMemo(() => quantileBreaks((layer?.rows ?? []).map((r) => valueOf(r) ?? 0)), [layer, normalize]); // eslint-disable-line react-hooks/exhaustive-deps
  const format = useMemo(() => (v: number) => (normalize ? formatRate(lang, v, normalize) : fv(lang, v)), [normalize, lang]);
  const wardName = (w: string) => wards.find((x) => x.ward === w)?.name ?? null;
  const highlight = useMemo(() => (recorte.ward ? (cellsByWard?.[recorte.ward] ?? []) : []), [recorte.ward, cellsByWard]);
  const pick = (ward: string) => setRecorte({ ...recorte, ward: recorte.ward === ward ? undefined : ward });

  if (!selected.length) {
    return (
      <p className="p-4 text-sm leading-relaxed text-muted">
        {t("Escolha as fontes do estudo na barra lateral (Adicionar fonte). Cada fonte com localização vira uma camada deste mapa, contada por ward no período do recorte.")}
      </p>
    );
  }
  return (
    <div className="space-y-3 p-4 text-sm">
      <fieldset>
        <legend className="mb-1 text-xs text-muted">{t("Camada que pinta o mapa")}</legend>
        <ul className="space-y-1">
          {selected.map((n) => {
            const c = camadas.find((x) => x.dataset === n);
            const f = fichas.find((x) => x.name === n);
            const can = located.includes(n);
            const total = c?.rows.reduce((s, r) => s + r.value, 0) ?? null;
            return (
              <li key={n}>
                <label className={`flex items-center gap-2 ${can ? "" : "opacity-60"}`}>
                  <input type="radio" name="camada" disabled={!can} checked={layer?.dataset === n} onChange={() => setActive(n)} />
                  <span className="min-w-0 flex-1 truncate">{f?.title ?? n}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted">
                    {!can ? t("sem localização") : loading || total === null ? "..." : `${formatValue(total)} ${c?.metric === "registros" ? t("registros") : (c?.metric ?? "")}`}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <label className="flex items-center gap-2 text-xs text-muted">
        {t("Medida")}
        <select value={normalize} onChange={(e) => setNormalize(e.target.value as Normalize)} className="rounded border border-border bg-background px-1 py-0.5 text-xs text-foreground">
          <option value="">{t("contagem")}</option>
          <option value="area_km2">{t("por km²")}</option>
          <option value="road_km">{t("por km de via")}</option>
          <option value="address_points">{t("por ponto de endereço")}</option>
        </select>
      </label>
      {state?.error && state.key === key && <p role="alert" className="text-xs">{state.error}</p>}
      {layer && cellsByWard ? (
        <figure aria-busy={loading}>
          <figcaption className="mb-1 text-xs text-muted">
            {layer.title} {t("por {grupo}", { grupo: "ward" })}{recorte.from || recorte.to ? ` · ${t("{de} a {ate}", { de: recorte.from ?? t("início"), ate: recorte.to ?? t("hoje") })}` : ` · ${t("todo o período")}`} · {t("clique num ward para recortar")}
          </figcaption>
          <MapView
            cells={cells}
            breaks={breaks}
            format={format}
            hint={t("clique para recortar a região")}
            highlight={highlight}
            labelOf={(cell) => {
              const w = wardOfCell.get(cell);
              return w ? `Ward ${w}${wardName(w) ? ` ${wardName(w)}` : ""}` : null;
            }}
            onSelect={(cell) => {
              const w = wardOfCell.get(cell);
              if (w) pick(w);
            }}
          />
          <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-muted" aria-label={t("Legenda")}>
            <span>{t("menos")}</span>
            {[0, ...breaks].map((b, i) => (
              <span key={i} className="flex items-center gap-1">
                <span className="inline-block h-3 w-5 rounded-sm" style={{ background: SEQUENTIAL[i] }} />
                <span className="tabular-nums">{i === 0 ? "" : `≥ ${format(b)}`}</span>
              </span>
            ))}
            <span>{t("mais")}</span>
          </div>
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer select-none text-muted">{t("Tabela por ward ({n})", { n: layer.rows.length })}</summary>
            <table className="mt-1 w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className="px-1 text-left font-medium">Ward</th>
                  <th scope="col" className="px-1 text-right font-medium">{normalize ? t("Taxa") : t("Registros")}</th>
                </tr>
              </thead>
              <tbody>
                {layer.rows.map((r) => (
                  <tr key={r.ward} className={`border-t border-border ${recorte.ward === r.ward ? "font-semibold" : ""}`}>
                    <td className="px-1">
                      <button type="button" className="text-left hover:text-accent" onClick={() => pick(r.ward)} aria-pressed={recorte.ward === r.ward}>
                        {r.ward} {wardName(r.ward) ?? ""}
                      </button>
                    </td>
                    <td className="px-1 text-right tabular-nums">{valueOf(r) === null ? "-" : format(valueOf(r)!)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </figure>
      ) : (
        !located.length && <p className="text-xs text-muted">{t("Nenhuma fonte do estudo tem localização: o mapa fica vazio.")}</p>
      )}
      {recorte.ward && (
        <p className="text-xs text-muted">
          {t("Recorte:")} Ward {recorte.ward} {wardName(recorte.ward) ?? ""}.{" "}
          <button type="button" className="underline hover:text-foreground" onClick={() => setRecorte({ ...recorte, ward: undefined })}>
            {t("Voltar para toda a cidade")}
          </button>
        </p>
      )}
    </div>
  );
}
