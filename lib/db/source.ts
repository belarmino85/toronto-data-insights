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
 * - Opção A2 (Vercel): `DUCKDB_BLOB_PATHNAME` aponta para o arquivo num Blob store privado
 *   ligado ao projeto; ele é baixado para o diretório temporário no primeiro acesso da
 *   instância e reaproveitado enquanto ela viver.
 * - Local e CI: arquivo em `DUCKDB_PATH` ou `data/toronto.duckdb`.
 */

export type DbSourceInfo = {
  mode: "local" | "blob";
  path: string;
  downloadMs: number | null;
  bytes: number | null;
};

let sourcePromise: Promise<DbSourceInfo> | null = null;

async function downloadFromBlob(pathname: string): Promise<DbSourceInfo> {
  const target = path.join(os.tmpdir(), "toronto.duckdb");
  const existing = await stat(target).catch(() => null);
  if (existing) {
    return { mode: "blob", path: target, downloadMs: 0, bytes: existing.size };
  }

  const { get } = await import("@vercel/blob");
  const started = performance.now();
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
  return { mode: "blob", path: target, downloadMs, bytes: size };
}

/** Resolve o caminho do banco uma vez por instância. */
export function resolveDbSource(): Promise<DbSourceInfo> {
  sourcePromise ??= (async () => {
    const pathname = process.env.DUCKDB_BLOB_PATHNAME;
    if (pathname) return downloadFromBlob(pathname);
    const local =
      process.env.DUCKDB_PATH ?? path.join(process.cwd(), "data", "toronto.duckdb");
    return { mode: "local", path: local, downloadMs: null, bytes: null };
  })();
  // Uma falha de download não pode ficar em cache: a próxima requisição tenta de novo.
  sourcePromise.catch(() => {
    sourcePromise = null;
  });
  return sourcePromise;
}
