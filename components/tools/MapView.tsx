"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import { cellToBoundary } from "h3-js";
import * as maplibregl from "maplibre-gl";
import { useEffect, useMemo, useRef } from "react";

import { configureMapWorker } from "./mapWorker";

/** Rampa sequencial azul (paleta de referência), do mais claro ao mais escuro. */
export const SEQUENTIAL = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
const BASEMAP = "https://tiles.openfreemap.org/styles/positron";

export function quantileBreaks(values: number[], steps = SEQUENTIAL.length): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 1; i < steps; i++) {
    const v = sorted[Math.floor((i / steps) * (sorted.length - 1))];
    if (out.length === 0 || v > out[out.length - 1]) out.push(v);
  }
  return out;
}

type Props = {
  cells: { cell: string; value: number }[];
  breaks: number[];
  format: (v: number) => string;
  onSelect: (cell: string) => void;
};

export default function MapView({ cells, breaks, format, onSelect }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  const geojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: cells.map((c) => ({
        type: "Feature" as const,
        properties: { cell: c.cell, value: c.value },
        geometry: { type: "Polygon" as const, coordinates: [cellToBoundary(c.cell, true)] },
      })),
    }),
    [cells],
  );

  useEffect(() => {
    if (!ref.current) return;
    configureMapWorker();
    const map = new maplibregl.Map({
      container: ref.current,
      style: BASEMAP,
      center: [-79.38, 43.7],
      zoom: 9.6,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8 });

    map.on("load", () => {
      map.addSource("cells", { type: "geojson", data: geojson });
      const color: unknown[] = ["step", ["get", "value"], SEQUENTIAL[0]];
      breaks.forEach((b, i) => color.push(b, SEQUENTIAL[Math.min(i + 1, SEQUENTIAL.length - 1)]));
      map.addLayer({
        id: "cells-fill",
        type: "fill",
        source: "cells",
        paint: { "fill-color": color as never, "fill-opacity": 0.78 },
      });
      map.addLayer({
        id: "cells-line",
        type: "line",
        source: "cells",
        paint: { "line-color": "#ffffff", "line-width": 0.5, "line-opacity": 0.7 },
      });
      if (geojson.features.length) {
        const bounds = new maplibregl.LngLatBounds();
        for (const f of geojson.features) for (const p of f.geometry.coordinates[0]) bounds.extend(p as [number, number]);
        map.fitBounds(bounds, { padding: 24, maxZoom: 14, duration: 0 });
      }
    });
    map.on("mousemove", "cells-fill", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = "pointer";
      popup.setLngLat(e.lngLat).setText(`${format(Number(f.properties.value))} · clique para ver os registros`).addTo(map);
    });
    map.on("mouseleave", "cells-fill", () => {
      map.getCanvas().style.cursor = "";
      popup.remove();
    });
    map.on("click", "cells-fill", (e) => {
      const cell = e.features?.[0]?.properties?.cell;
      if (cell) onSelectRef.current(String(cell));
    });
    return () => map.remove();
  }, [geojson, breaks, format]);

  return <div ref={ref} className="h-80 w-full overflow-hidden rounded-md" />;
}
