// Publicação do banco no Blob privado da Vercel (ADR-001, opção A2).
//
//   node scripts/blob-db.mjs check   <fingerprint.json>   -> imprime "changed" ou "unchanged"
//   node scripts/blob-db.mjs publish <fingerprint.json>   -> envia o banco e troca o ponteiro
//
// Cada versão vai para db/toronto-<data>-<impressão>.duckdb; o ponteiro db/current.json diz
// qual é a vigente. A função lê o ponteiro no cold start, então a troca não exige deploy.
// Instâncias já abertas seguem com a versão anterior até serem recicladas; por isso as duas
// versões anteriores são mantidas e só as mais antigas são apagadas.
// Requer BLOB_READ_WRITE_TOKEN no ambiente (segredo do GitHub Actions).

import { createReadStream, readFileSync, statSync } from "node:fs";
import { del, get, list, put } from "@vercel/blob";

const POINTER = "db/current.json";
const PREFIX = "db/toronto-";
const KEEP_VERSIONS = 3;

async function readPointer() {
  const result = await get(POINTER, { access: "private" }).catch(() => null);
  if (!result || result.statusCode !== 200) return null;
  return JSON.parse(await new Response(result.stream).text());
}

async function check(fp) {
  const current = await readPointer();
  const changed = !current || current.fingerprint !== fp.fingerprint;
  console.log(changed ? "changed" : "unchanged");
  if (current) console.error(`vigente: ${current.pathname} (${current.published_at})`);
}

async function publish(fp) {
  const report = JSON.parse(readFileSync("data/build_report.json", "utf8"));
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13); // AAAAMMDDTHHMM
  const pathname = `${PREFIX}${stamp}-${fp.fingerprint.slice(0, 12)}.duckdb`;
  const bytes = statSync("data/toronto.duckdb").size;

  const started = Date.now();
  await put(pathname, createReadStream("data/toronto.duckdb"), {
    access: "private",
    multipart: true,
    addRandomSuffix: false,
    contentType: "application/octet-stream",
  });
  const uploadMs = Date.now() - started;

  const pointer = {
    pathname,
    bytes,
    fingerprint: fp.fingerprint,
    sources: fp.sources,
    published_at: new Date().toISOString(),
    core: report.core,
    coverage: report.coverage,
  };
  await put(POINTER, JSON.stringify(pointer, null, 2), {
    access: "private",
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });

  const { blobs } = await list({ prefix: PREFIX, limit: 1000 });
  const old = blobs
    .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))
    .slice(KEEP_VERSIONS)
    .map((b) => b.url);
  if (old.length) await del(old);

  console.log(JSON.stringify({ pathname, bytes, uploadMs, removed: old.length }, null, 2));
}

const [command, fpPath] = process.argv.slice(2);
if (!process.env.BLOB_READ_WRITE_TOKEN) {
  console.error("BLOB_READ_WRITE_TOKEN ausente: configure o segredo do repositório.");
  process.exit(2);
}
const fp = JSON.parse(readFileSync(fpPath, "utf8"));
if (command === "check") await check(fp);
else if (command === "publish") await publish(fp);
else {
  console.error("uso: node scripts/blob-db.mjs <check|publish> <fingerprint.json>");
  process.exit(2);
}
