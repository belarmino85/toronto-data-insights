// Copia o worker do MapLibre para public/, com a versão no nome (cache longo sem conflito).
// O MapLibre 6 procura o worker ao lado do próprio script; depois do empacotamento do Next esse
// caminho não existe e o servidor devolve HTML, e o mapa fica em branco. O componente aponta
// para esta cópia com setWorkerUrl (components/tools/mapWorker.ts). Roda antes de dev e build.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const pkg = path.join(root, "node_modules", "maplibre-gl");
const { version } = JSON.parse(readFileSync(path.join(pkg, "package.json"), "utf8"));
const outDir = path.join(root, "public", "maplibre");
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (f.startsWith("maplibre-gl-worker-")) rmSync(path.join(outDir, f));
copyFileSync(path.join(pkg, "dist", "maplibre-gl-worker.mjs"), path.join(outDir, `maplibre-gl-worker-${version}.mjs`));
console.log(`maplibre-gl-worker-${version}.mjs copiado para public/maplibre`);
