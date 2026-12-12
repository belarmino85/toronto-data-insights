import "server-only";

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

import { parseStudyManifest, type StudyEntry } from "./study_sql.ts";

/**
 * Arquivos da camada Study (Roadmap, M5): manifesto lido do lakehouse no Hugging Face (público,
 * sem token) e arquivos baixados sob demanda para o diretório temporário da função. O disco da
 * Vercel tem 512 MB e já guarda o banco curado (cerca de 105 MB): as fontes Study ficam num
 * orçamento próprio e as menos usadas saem primeiro.
 * Medição na Vercel (iad1, 12/12/2026): 5 arquivos de 344 MB em 2,5 s; como views, ~200 MB de memória.
 */

const BASE =
  process.env.STUDY_BASE_URL ??
  "https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse/resolve/main/";
const MANIFEST_TTL_MS = 60 * 60 * 1000;
export const STUDY_DISK_BUDGET = Number(process.env.STUDY_DISK_BUDGET ?? 360_000_000);
export const STUDY_DIR = (process.env.STUDY_DIR ?? path.join(os.tmpdir(), "tdi-study")).replaceAll("\\", "/");

let manifest: { at: number; entries: Promise<StudyEntry[]> } | null = null;

async function fetchManifest(): Promise<StudyEntry[]> {
  const res = await fetch(`${BASE}study/manifest.json`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Manifesto da camada Study indisponível (HTTP ${res.status}).`);
  return parseStudyManifest(await res.json());
}

/** Manifesto da camada Study, relido a cada hora; numa falha, segue com o último lido. */
export function getStudyManifest(): Promise<StudyEntry[]> {
  const now = Date.now();
  if (!manifest || now - manifest.at > MANIFEST_TTL_MS) {
    const previous = manifest?.entries;
    const entries = fetchManifest().catch((error) => {
      if (previous) return previous;
      manifest = null;
      throw error;
    });
    manifest = { at: now, entries };
  }
  return manifest.entries;
}

/** Nome do arquivo local: muda quando o lakehouse republica a fonte. */
export function localFile(e: StudyEntry): string {
  const v = createHash("sha256").update(`${e.builtAt}|${e.bytes}`).digest("hex").slice(0, 12);
  return `${STUDY_DIR}/${e.name}-${v}.parquet`;
}

const lastUsed = new Map<string, number>();
const inflight = new Map<string, Promise<void>>();

async function download(e: StudyEntry, target: string): Promise<void> {
  const res = await fetch(`${BASE}${e.file}`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok || !res.body) throw new Error(`Não foi possível baixar ${e.name} (HTTP ${res.status}).`);
  const partial = `${target}.${process.pid}.${Date.now()}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>), createWriteStream(partial));
    const { size } = await stat(partial);
    if (size !== e.bytes) throw new Error(`Arquivo de ${e.name} incompleto (${size} de ${e.bytes} bytes).`);
    await rename(partial, target);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

/** Remove arquivos fora do orçamento, dos menos usados para os mais usados, poupando `keep`. */
async function evict(keep: Set<string>): Promise<void> {
  const names = await readdir(STUDY_DIR).catch(() => [] as string[]);
  const files = await Promise.all(
    names
      .filter((n) => n.endsWith(".parquet"))
      .map(async (n) => {
        const p = `${STUDY_DIR}/${n}`;
        const s = await stat(p).catch(() => null);
        return s ? { p, size: s.size, used: lastUsed.get(p) ?? s.mtimeMs } : null;
      }),
  );
  const present = files.filter((f): f is NonNullable<typeof f> => f !== null);
  let total = present.reduce((s, f) => s + f.size, 0);
  for (const f of present.sort((a, b) => a.used - b.used)) {
    if (total <= STUDY_DISK_BUDGET) break;
    if (keep.has(f.p)) continue;
    await rm(f.p, { force: true });
    lastUsed.delete(f.p);
    total -= f.size;
  }
}

/**
 * Garante no disco os arquivos das fontes pedidas (no máximo 5 por estudo) e devolve o caminho de
 * cada uma. Baixa em paralelo, nunca o mesmo arquivo duas vezes ao mesmo tempo.
 */
export async function ensureStudyFiles(entries: readonly StudyEntry[]): Promise<Map<string, string>> {
  const total = entries.reduce((s, e) => s + e.bytes, 0);
  if (total > STUDY_DISK_BUDGET) {
    throw new Error(`As fontes escolhidas somam ${Math.round(total / 1e6)} MB, acima do limite de ${Math.round(STUDY_DISK_BUDGET / 1e6)} MB do estudo: tire uma fonte grande.`);
  }
  await mkdir(STUDY_DIR, { recursive: true });
  const paths = new Map(entries.map((e) => [e.name, localFile(e)]));
  await evict(new Set(paths.values()));
  await Promise.all(
    entries.map(async (e) => {
      const target = paths.get(e.name)!;
      if (await stat(target).then(() => true, () => false)) return;
      let job = inflight.get(target);
      if (!job) {
        job = download(e, target).finally(() => inflight.delete(target));
        inflight.set(target, job);
      }
      await job;
    }),
  );
  const now = Date.now();
  for (const p of paths.values()) lastUsed.set(p, now);
  return paths;
}

/** Arquivos Study presentes no disco agora (nome da fonte -> caminho), para montar o banco. */
export async function presentStudyFiles(entries: readonly StudyEntry[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of entries) {
    const p = localFile(e);
    if (await stat(p).then(() => true, () => false)) out.set(e.name, p);
  }
  return out;
}
