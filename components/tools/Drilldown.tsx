"use client";

import { useEffect, useState } from "react";

import { useI18n } from "../i18n";

type Target = { dataset: string; cell?: string; ward?: string; from?: string; to?: string; label: string };
type Result = { ok: boolean; error?: string; title?: string; columns?: string[]; rows?: Record<string, unknown>[]; truncated?: boolean };

/** Detalhe dos registros, buscado em /api/drilldown sem passar pelo modelo. */
export function Drilldown({ target, onClose }: { target: Target; onClose: () => void }) {
  const { t } = useI18n();
  const [data, setData] = useState<Result | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ dataset: target.dataset });
    for (const k of ["cell", "ward", "from", "to"] as const) if (target[k]) params.set(k, target[k]!);
    const ctrl = new AbortController();
    fetch(`/api/drilldown?${params}`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then(setData)
      .catch((e) => {
        if (e.name !== "AbortError") setData({ ok: false, error: String(e) });
      });
    return () => ctrl.abort();
  }, [target]);

  const cols = (data?.columns ?? []).filter((c) => !["lat", "lon", "cell"].includes(c));
  return (
    <div className="mt-2 rounded-md border border-border bg-panel p-2 text-xs">
      <div className="mb-1 flex items-center justify-between">
        <strong>{t("Registros: {alvo}", { alvo: target.label })}</strong>
        <button type="button" onClick={onClose} className="text-muted hover:text-foreground">
          {t("Fechar")}
        </button>
      </div>
      {!data && <p className="text-muted">{t("Carregando...")}</p>}
      {data && !data.ok && <p className="text-red-600">{data.error}</p>}
      {data?.ok && (
        <div className="max-h-64 overflow-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c} className="sticky top-0 bg-panel px-1 py-0.5 text-left font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows!.map((r, i) => (
                <tr key={i} className="border-t border-border">
                  {cols.map((c) => (
                    <td key={c} className="px-1 py-0.5">
                      {r[c] === null ? "" : String(r[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-muted">
            {t("{n} registro(s)", { n: data.rows!.length })}{data.truncated ? ` ${t("(primeiros 100)")}` : ""}.
          </p>
        </div>
      )}
    </div>
  );
}

export type DrilldownTarget = Target;
