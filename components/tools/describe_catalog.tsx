import type { DescribeCatalogOutput } from "@/lib/tools/describe_catalog";

import { Caveats, ToolCard } from "./Caveats";

export function DescribeCatalog({ output }: { output: DescribeCatalogOutput }) {
  return (
    <ToolCard title="Fontes disponíveis" subtitle={`${output.datasets.length} dataset(s)`}>
      <div className="space-y-2">
        {output.datasets.map((d) => (
          <article key={d.name} className="rounded-md bg-panel p-2 text-xs">
            <h4 className="text-sm font-medium">{d.title}</h4>
            <p className="text-muted">{d.description}</p>
            <p className="mt-1">
              <span className="text-muted">Período:</span> {d.period ?? "-"} · <span className="text-muted">Localização:</span>{" "}
              {d.location}
              {d.spatialCoverage !== null ? ` (${(d.spatialCoverage * 100).toFixed(1)}%)` : ""}
            </p>
            <p>
              <span className="text-muted">Métricas:</span> {Object.keys(d.metrics).join(", ")}
            </p>
            {Object.entries(d.dimensions).map(([dim, values]) => (
              <p key={dim}>
                <span className="text-muted">{dim}:</span> {values.slice(0, 8).join(", ")}
                {values.length > 8 ? "..." : ""}
              </p>
            ))}
            <Caveats items={d.caveats} />
          </article>
        ))}
      </div>
    </ToolCard>
  );
}
