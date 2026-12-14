"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import { cellToBoundary } from "h3-js";
import * as maplibregl from "maplibre-gl";
import { useEffect, useMemo, useRef } from "react";

import { configureMapWorker } from "./mapWorker";
import { useI18n } from "../i18n";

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
  /** texto do tooltip depois do valor */
  hint?: string;
  /** células destacadas com contorno (ex.: o ward do recorte) */
  highlight?: string[];
  /** rótulo de cada célula no tooltip (ex.: nome do ward) */
  labelOf?: (cell: string) => string | null;
};

export default function MapView({ cells, breaks, format, onSelect, hint: hintProp, highlight, labelOf }: Props) {
  const { t } = useI18n();
  const hint = hintProp ?? t("clique para ver os registros");
  const ref = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  const labelRef = useRef(labelOf);
  const mapRef = useRef<maplibregl.Map | null>(null);
  useEffect(() => {
    onSelectRef.current = onSelect;
    labelRef.current = labelOf;
  }, [onSelect, labelOf]);
  const highlightGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: (highlight ?? []).map((c) => ({
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Polygon" as const, coordinates: [cellToBoundary(c, true)] },
      })),
    }),
    [highlight],
  );
  const highlightRef = useRef(highlightGeo);
  useEffect(() => {
    highlightRef.current = highlightGeo;
    const src = mapRef.current?.getSource("highlight") as maplibregl.GeoJSONSource | undefined;
    src?.setData(highlightGeo);
  }, [highlightGeo]);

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
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8, className: "map-tip", maxWidth: "200px" });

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
      map.addSource("highlight", { type: "geojson", data: highlightRef.current });
      map.addLayer({ id: "highlight-line", type: "line", source: "highlight", paint: { "line-color": "#111827", "line-width": 2 } });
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
      const name = labelRef.current?.(String(f.properties.cell));
      popup.setLngLat(e.lngLat).setText(`${name ? `${name}: ` : ""}${format(Number(f.properties.value))} · ${hint}`).addTo(map);
    });
    map.on("mouseleave", "cells-fill", () => {
      map.getCanvas().style.cursor = "";
      popup.remove();
    });
    map.on("click", "cells-fill", (e) => {
      const cell = e.features?.[0]?.properties?.cell;
      if (cell) onSelectRef.current(String(cell));
    });
    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, [geojson, breaks, format, hint]);

  return <div ref={ref} className="h-80 w-full overflow-hidden rounded-md" />;
}
