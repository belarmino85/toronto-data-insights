import "server-only";

import { createWriteStream } from "node:fs";
import { rename, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

/**
 * De onde vem o arquivo do banco (ADR-001).
 * - Opção A2 (Vercel): `DUCKDB_BLOB_PATHNAME` aponta para um Blob store privado ligado ao
 *   projeto. Se terminar em `.json`, é o ponteiro publicado pela ingestão
 *   (`scripts/blob-db.mjs`), que diz qual versão do banco está vigente; senão, é o próprio
 *   arquivo. O banco é baixado para o diretório temporário no primeiro acesso da instância e
 *   reaproveitado enquanto ela viver.
 * - Local e CI: arquivo em `DUCKDB_PATH` ou `data/toronto.duckdb`.
 */

export type DbSourceInfo = {
  mode: "local" | "blob";
  path: string;
  pathname: string | null;
  downloadMs: number | null;
  bytes: number | null;
};

let sourcePromise: Promise<DbSourceInfo> | null = null;

async function resolvePointer(pathname: string): Promise<string> {
  if (!pathname.endsWith(".json")) return pathname;
  const { get } = await import("@vercel/blob");
  const result = await get(pathname, { access: "private" });
  if (!result || result.statusCode !== 200) {
    throw new Error(`Ponteiro do banco não encontrado no Blob: ${pathname}`);
  }
  const pointer = (await new Response(result.stream).json()) as { pathname?: unknown };
  if (typeof pointer.pathname !== "string" || !pointer.pathname.endsWith(".duckdb")) {
    throw new Error(`Ponteiro do banco inválido: ${pathname}`);
  }
  return pointer.pathname;
}

async function downloadFromBlob(configured: string): Promise<DbSourceInfo> {
  const started = performance.now();
  const pathname = await resolvePointer(configured);
  const target = path.join(os.tmpdir(), path.posix.basename(pathname));
  const existing = await stat(target).catch(() => null);
  if (existing) {
    return { mode: "blob", path: target, pathname, downloadMs: 0, bytes: existing.size };
  }

  const { get } = await import("@vercel/blob");
  const result = await get(pathname, { access: "private" });
  if (!result || result.statusCode !== 200) {
    throw new Error(`Arquivo do banco não encontrado no Blob: ${pathname}`);
  }
  // Grava num arquivo parcial e renomeia: uma falha no meio nunca deixa um banco truncado.
  const partial = `${target}.${process.pid}.part`;
  await pipeline(
    Readable.fromWeb(result.stream as unknown as WebReadableStream<Uint8Array>),
    createWriteStream(partial),
  );
  await rename(partial, target);
  const downloadMs = Math.round(performance.now() - started);
  // O tamanho vem do arquivo gravado: no download em fluxo o Blob nem sempre informa o tamanho.
  const { size } = await stat(target);
  return { mode: "blob", path: target, pathname, downloadMs, bytes: size };
}

/** Resolve o caminho do banco uma vez por instância. */
export function resolveDbSource(): Promise<DbSourceInfo> {
  sourcePromise ??= (async () => {
    const pathname = process.env.DUCKDB_BLOB_PATHNAME;
    if (pathname) return downloadFromBlob(pathname);
    const local =
      process.env.DUCKDB_PATH ?? path.join(process.cwd(), "data", "toronto.duckdb");
    return { mode: "local", path: local, pathname: null, downloadMs: null, bytes: null };
  })();
  // Uma falha de download não pode ficar em cache: a próxima requisição tenta de novo.
  sourcePromise.catch(() => {
    sourcePromise = null;
  });
  return sourcePromise;
}
