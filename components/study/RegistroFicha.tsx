"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { useI18n } from "../i18n";
import type { ColunaMeta } from "./ColunaInfo";

const PointMapView = dynamic(() => import("../tools/PointMapView"), {
  ssr: false,
  loading: () => <div className="h-96 w-full animate-pulse rounded-md bg-panel" />,
});

const LAT = /^(lat|latitude|y_lat)$/i;
const LON = /^(lon|lng|long|longitude|x_lon)$/i;
const COLORS = { registro: "#2563eb" };

type Props = {
  dataset: string;
  rowKey: string;
  colunas: ColunaMeta[];
  wardAtual?: string;
  onWard: (ward: string) => void;
  onClose: () => void;
};

const show = (v: unknown, sim = "sim", nao = "não") => (v === null || v === undefined || v === "" ? null : typeof v === "boolean" ? (v ? sim : nao) : String(v));

/** Ficha de um registro: todas as colunas com o texto inteiro, a explicação de cada uma e o ponto no mapa. */
export function RegistroFicha({ dataset, rowKey, colunas, wardAtual, onWard, onClose }: Props) {
  const { t } = useI18n();
  const [res, setRes] = useState<{ key: string; registro?: Record<string, unknown>; erro?: string } | null>(null);
  const [vazias, setVazias] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/tabela", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: { dataset }, registro: rowKey }), signal: ctrl.signal })
      .then((r) => r.json())
      .then((j: { ok: boolean; registro?: Record<string, unknown>; error?: string }) => setRes({ key: rowKey, ...(j.ok ? { registro: j.registro } : { erro: j.error ?? t("Registro indisponível.") }) }))
      .catch((e: unknown) => {
        if ((e as Error).name !== "AbortError") setRes({ key: rowKey, erro: t("Registro indisponível.") });
      });
    return () => ctrl.abort();
  }, [dataset, rowKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const r = res?.key === rowKey ? res.registro : undefined;
  const erro = res?.key === rowKey ? res.erro : undefined;
  const latCol = colunas.find((c) => LAT.test(c.name));
  const lonCol = colunas.find((c) => LON.test(c.name));
  const lat = r && latCol ? Number(r[latCol.name]) : NaN;
  const lon = r && lonCol ? Number(r[lonCol.name]) : NaN;
  const temPonto = Number.isFinite(lat) && Number.isFinite(lon) && lat > 43 && lat < 44.5 && lon > -80 && lon < -78.5;
  const ward = r && typeof r.ward === "string" && /^\d{2}$/.test(r.ward) ? r.ward : null;
  const linhas = colunas.filter((c) => vazias || show(r?.[c.name]) !== null);

  return (
    <aside aria-label={t("Ficha do registro")} className="absolute inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-border bg-background shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <p className="text-xs font-medium">{t("Ficha do registro")}</p>
        <button type="button" aria-label={t("Fechar a ficha")} className="h-7 w-7 rounded text-muted hover:text-foreground" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        {!r && !erro && <p className="text-muted">{t("Lendo o registro...")}</p>}
        {erro && <p className="text-muted">{erro}</p>}
        {r && (
          <>
            {temPonto && (
              <div className="space-y-1">
                <PointMapView points={[{ id: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon, category: "registro" }]} colors={COLORS} />
                <p className="text-[11px] text-muted">{t("Ponto pelas colunas {lat} e {lon}.", { lat: latCol!.name, lon: lonCol!.name })}</p>
              </div>
            )}
            {ward && ward !== wardAtual && (
              <button type="button" className="h-7 rounded-md border border-border px-2 hover:border-muted" onClick={() => onWard(ward)}>
                {t("Recortar o estudo no ward {ward}", { ward })}
              </button>
            )}
            <label className="flex items-center gap-1.5 text-muted">
              <input type="checkbox" checked={vazias} onChange={(e) => setVazias(e.target.checked)} />
              {t("Mostrar colunas vazias")}
            </label>
            <dl className="divide-y divide-border/60">
              {linhas.map((c) => (
                <div key={c.name} className="grid grid-cols-[minmax(7rem,40%)_1fr] gap-2 py-1.5">
                  <dt className="min-w-0">
                    <span className="block truncate font-mono text-muted" title={c.name}>
                      {c.name}
                    </span>
                    {c.description && <span className="block text-[11px] leading-snug text-muted/80">{c.description}</span>}
                  </dt>
                  <dd className="min-w-0 whitespace-pre-wrap break-words">
                    {show(r[c.name], t("sim"), t("não")) ?? <span className="text-muted">{t("vazio")}</span>}
                    {c.values && show(r[c.name]) && c.values[String(r[c.name])] && <span className="block text-[11px] text-muted">{c.values[String(r[c.name])]}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </div>
    </aside>
  );
}
