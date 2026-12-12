import * as maplibregl from "maplibre-gl";

/**
 * Aponta o MapLibre para a cópia do worker em public/maplibre (scripts/copy-maplibre-worker.mjs).
 * Sem isso o MapLibre 6 procura o worker ao lado do script empacotado, recebe HTML e não desenha.
 */
export function configureMapWorker(): void {
  const url = `/maplibre/maplibre-gl-worker-${maplibregl.getVersion()}.mjs`;
  if (maplibregl.getWorkerUrl() !== url) maplibregl.setWorkerUrl(url);
}
