"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import * as maplibregl from "maplibre-gl";
import { useEffect, useMemo, useRef } from "react";

import { configureMapWorker } from "./mapWorker";

const BASEMAP = "https://tiles.openfreemap.org/styles/positron";

type Props = {
  points: { id: string; lat: number; lon: number; category: string }[];
  /** categoria -> cor já resolvida (o MapLibre não lê variáveis CSS) */
  colors: Record<string, string>;
};

/** Um círculo por registro, colorido pela categoria, com borda clara para separar pontos sobrepostos. */
export default function PointMapView({ points, colors }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const geojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: points.map((p) => ({
        type: "Feature" as const,
        properties: { id: p.id, category: p.category },
        geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
      })),
    }),
    [points],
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
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8, className: "map-tip", maxWidth: "200px" });

    map.on("load", () => {
      map.addSource("points", { type: "geojson", data: geojson });
      const match: unknown[] = ["match", ["get", "category"]];
      for (const [name, color] of Object.entries(colors)) match.push(name, color);
      match.push("#888888");
      map.addLayer({
        id: "points",
        type: "circle",
        source: "points",
        paint: {
          "circle-color": match as never,
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3, 14, 7],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1,
          "circle-opacity": 0.9,
        },
      });
      if (geojson.features.length) {
        const bounds = new maplibregl.LngLatBounds();
        for (const f of geojson.features) bounds.extend(f.geometry.coordinates as [number, number]);
        map.fitBounds(bounds, { padding: 24, maxZoom: 14, duration: 0 });
      }
    });
    map.on("mousemove", "points", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = "pointer";
      popup.setLngLat(e.lngLat).setText(`${f.properties.category} · ${f.properties.id}`).addTo(map);
    });
    map.on("mouseleave", "points", () => {
      map.getCanvas().style.cursor = "";
      popup.remove();
    });
    return () => map.remove();
  }, [geojson, colors]);

  return <div ref={ref} className="h-96 w-full overflow-hidden rounded-md" />;
}
