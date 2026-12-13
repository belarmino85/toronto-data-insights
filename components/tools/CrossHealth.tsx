"use client";

import type { CrossHealth as Health, CrossSide } from "@/lib/queries/spec";

import { SERIES_VARS } from "../format";
import { useI18n } from "../i18n";
import { usePersona } from "../study/stores";

/**
 * Saúde do cruzamento (Roadmap P1-04): quanto de cada fonte entrou no cruzamento e por que o resto
 * ficou de fora. Para cada lado, uma barra empilhada (com par, localizado sem par, sem localização)
 * e uma frase.
 */
function Side({ side, other }: { side: CrossSide; other: string }) {
  const { t, locale } = useI18n();
  const pct = (n: number) => (side.total ? (n / side.total).toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 }) : "-");
  const unlocated = Math.max(0, side.total - side.located);
  const locatedNoPair = Math.max(0, side.located - side.matched);
  const parts = [
    { key: "par", n: side.matched, color: SERIES_VARS[0], label: t("com par") },
    { key: "sem", n: locatedNoPair, color: SERIES_VARS[1], label: t("localizados sem par") },
    { key: "nao", n: unlocated, color: "var(--grid)", label: t("sem localização") },
  ];
  return (
    <div className="mb-1.5">
      <div className="flex h-2 w-full overflow-hidden rounded bg-panel" role="img" aria-label={parts.map((p) => `${p.label}: ${pct(p.n)}`).join("; ")}>
        {side.total > 0 &&
          parts.map((p) => (p.n > 0 ? <div key={p.key} style={{ width: `${(p.n / side.total) * 100}%`, background: p.color }} title={`${p.label}: ${p.n.toLocaleString(locale)}`} /> : null))}
      </div>
      <p className="mt-0.5">
        {t("{p} dos {n} registros de {fonte} têm par em {outra}; {q} não têm localização.", {
          p: pct(side.matched),
          n: side.total.toLocaleString(locale),
          fonte: side.title,
          outra: other,
          q: pct(unlocated),
        })}
      </p>
    </div>
  );
}

export function CrossHealth({ health }: { health: Health }) {
  const { t, locale } = useI18n();
  const persona = usePersona();
  return (
    <details className="mt-2 text-xs text-muted" open={persona !== "simples" || undefined}>
      <summary className="cursor-pointer select-none">{t("Saúde do cruzamento")}</summary>
      <div className="mt-1">
        <Side side={health.a} other={health.b.title} />
        <Side side={health.b} other={health.a.title} />
        {health.pairsMax !== null && (
          <p>
            {t("Pares por registro com par: mediana {m}, máximo {x}.", {
              m: (health.pairsMedian ?? 0).toLocaleString(locale, { maximumFractionDigits: 1 }),
              x: health.pairsMax.toLocaleString(locale),
            })}
            {health.pairsMax > 20 && ` ${t("Um registro casa com muitos da outra fonte: contagens do cruzamento podem inflar.")}`}
          </p>
        )}
      </div>
    </details>
  );
}
