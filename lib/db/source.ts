import "server-only";

import { createWriteStream } from "node:fs";
import { rename, stat, statfs, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

import { SourceTracker, urlFor, versionLabel, type DbSourceInfo, type Pointer } from "./version.ts";

/**
 * De onde vem o arquivo do banco (ADR-001).
 * - Opção A3 (Vercel, vigente): `DUCKDB_BASE_URL` é a base pública do dataset do Hugging Face
 *   publicado pela ingestão (`scripts/hf_db.py`); o ponteiro `db/current.json` diz qual versão
 *   está vigente. Lido sem token; mesma troca de versão e mesmo disco temporário da A2.
 * - Opção A2 (anterior): `DUCKDB_BLOB_PATHNAME` aponta para um Blob store privado ligado ao
 *   projeto. Se terminar em `.json`, é o ponteiro publicado pela ingestão
 *   (`scripts/blob-db.mjs`), que diz qual versão do banco está vigente; senão, é o próprio
 *   arquivo. O banco é baixado para o diretório temporário no primeiro acesso da instância; com
 *   ponteiro, a instância o relê a cada 15 minutos e passa à versão nova quando ela muda.
 * - Local e CI: arquivo em `DUCKDB_PATH` ou `data/toronto.duckdb`.
 */

export type { DbSourceInfo } from "./version.ts";

type RawPointer = { pathname?: unknown; bytes?: unknown; published_at?: unknown };

const POINTER = "db/current.json";

function parsePointer(pointer: RawPointer, where: string): Pointer {
  if (typeof pointer.pathname !== "string" || !pointer.pathname.endsWith(".duckdb")) {
    throw new Error(`Ponteiro do banco inválido: ${where}`);
  }
  return {
    pathname: pointer.pathname,
    bytes: typeof pointer.bytes === "number" ? pointer.bytes : null,
    publishedAt: typeof pointer.published_at === "string" ? pointer.published_at.slice(0, 40) : null,
  };
}

async function readUrlPointer(base: string): Promise<Pointer> {
  const url = urlFor(base, POINTER);
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Ponteiro do banco indisponível (HTTP ${res.status}): ${url}`);
  return parsePointer((await res.json()) as RawPointer, url);
}

async function readPointer(pathname: string): Promise<Pointer> {
  if (!pathname.endsWith(".json")) return { pathname, bytes: null, publishedAt: null };
  const { get } = await import("@vercel/blob");
  const result = await get(pathname, { access: "private" });
  if (!result || result.statusCode !== 200) {
    throw new Error(`Ponteiro do banco não encontrado no Blob: ${pathname}`);
  }
  return parsePointer((await new Response(result.stream).json()) as RawPointer, pathname);
}

/**
 * O diretório temporário da Vercel é pequeno e divide espaço com as fontes Study (ADR-002): uma
 * versão nova só é baixada se couber ao lado da atual, com folga de 10%.
 */
async function assertRoomFor(bytes: number | null) {
  if (!bytes) return;
  const fs = await statfs(os.tmpdir()).catch(() => null);
  if (!fs) return;
  const free = Number(fs.bavail) * Number(fs.bsize);
  if (free < bytes * 1.1) throw new Error(`Sem espaço no disco temporário para a versão nova do banco (${bytes} bytes; livres ${free}).`);
}

/** Corpo do arquivo do banco, do Blob (A2) ou da URL pública (A3). */
async function openDb(pathname: string): Promise<ReadableStream<Uint8Array>> {
  const base = urlBase();
  if (base) {
    const url = urlFor(base, pathname);
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok || !res.body) throw new Error(`Arquivo do banco indisponível (HTTP ${res.status}): ${url}`);
    return res.body;
  }
  const { get } = await import("@vercel/blob");
  const result = await get(pathname, { access: "private" });
  if (!result || result.statusCode !== 200) {
    throw new Error(`Arquivo do banco não encontrado no Blob: ${pathname}`);
  }
  return result.stream;
}

async function download(pointer: Pointer, checkRoom: boolean): Promise<DbSourceInfo> {
  const started = performance.now();
  const { pathname, publishedAt } = pointer;
  const target = path.join(os.tmpdir(), path.posix.basename(pathname));
  const base = { mode: urlBase() ? ("url" as const) : ("blob" as const), path: target, pathname, version: versionLabel(pathname), publishedAt };
  const existing = await stat(target).catch(() => null);
  if (existing) return { ...base, downloadMs: 0, bytes: existing.size };
  if (checkRoom) await assertRoomFor(pointer.bytes);

  const body = await openDb(pathname);
  // Grava num arquivo parcial e renomeia: uma falha no meio nunca deixa um banco truncado.
  const partial = `${target}.${process.pid}.part`;
  try {
    await pipeline(
      Readable.fromWeb(body as unknown as WebReadableStream<Uint8Array>),
      createWriteStream(partial),
    );
  } catch (error) {
    await unlink(partial).catch(() => {});
    throw error;
  }
  await rename(partial, target);
  const downloadMs = Math.round(performance.now() - started);
  // O tamanho vem do arquivo gravado: no download em fluxo o Blob nem sempre informa o tamanho.
  const { size } = await stat(target);
  return { ...base, downloadMs, bytes: size };
}

function localSource(): DbSourceInfo {
  const local = process.env.DUCKDB_PATH ?? path.join(process.cwd(), "data", "toronto.duckdb");
  return { mode: "local", path: local, pathname: null, downloadMs: null, bytes: null, version: versionLabel(local), publishedAt: null };
}

const urlBase = () => process.env.DUCKDB_BASE_URL || null;
const configured = () => process.env.DUCKDB_BLOB_PATHNAME;

/** Ponteiro vigente: URL pública (A3) tem precedência sobre o Blob (A2). */
const latestPointer = (): (() => Promise<Pointer>) | undefined => {
  const base = urlBase();
  if (base) return () => readUrlPointer(base);
  // No Blob, só há o que reler quando o caminho configurado é o ponteiro (.json).
  return configured()?.endsWith(".json") ? () => readPointer(configured() as string) : undefined;
};

const tracker = new SourceTracker({
  initial: async () => {
    const base = urlBase();
    if (base) return download(await readUrlPointer(base), false);
    const pathname = configured();
    return pathname ? download(await readPointer(pathname), false) : localSource();
  },
  latest: latestPointer(),
  fetch: (pointer) => download(pointer, true),
  onSwitch: (previous, next) => {
    console.log(JSON.stringify({ event: "db_version_switch", from: previous.version, to: next.version, downloadMs: next.downloadMs }));
    // As instâncias que usam o arquivo antigo fecham em até 60 s (connection.ts); no Linux o
    // arquivo pode ser removido mesmo aberto, e o espaço volta quando a última instância fecha.
    if (previous.mode !== "local" && previous.path !== next.path) {
      setTimeout(() => void unlink(previous.path).catch(() => {}), 120_000).unref?.();
    }
  },
  onError: (error) => console.error(JSON.stringify({ event: "db_version_check_failed", error: error instanceof Error ? error.message : String(error) })),
});

/**
 * Versão do banco em uso pela instância. A primeira chamada resolve (e baixa, na Vercel); as
 * seguintes devolvem a versão atual e, a cada 15 minutos, conferem o ponteiro em segundo plano.
 */
export function resolveDbSource(): Promise<DbSourceInfo> {
  return tracker.get();
}
