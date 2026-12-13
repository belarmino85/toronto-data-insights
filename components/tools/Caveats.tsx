"use client";

import { useI18n } from "../i18n";

export function Caveats({ items }: { items: string[] }) {
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <details className="mt-2 text-xs text-muted">
      <summary className="cursor-pointer select-none">{t("Ressalvas dos dados ({n})", { n: items.length })}</summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {items.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </details>
  );
}

export function ToolCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="my-2 rounded-lg border border-border bg-background p-3">
      <header className="mb-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
      </header>
      {children}
    </section>
  );
}
