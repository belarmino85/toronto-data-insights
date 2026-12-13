import { connection } from "next/server";

import catalogo from "@/public/catalogo.json";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { langFromHeaders, translator } from "@/lib/i18n";

/**
 * Fila de pedidos de inclusão (Roadmap, M4): um dataset do catálogo que ainda não pode entrar num
 * estudo recebe pedidos. Cada pedido é um arquivo pequeno no Blob privado, só com o dataset e a
 * hora: nenhum dado de quem pediu é guardado. A contagem orienta o que o lakehouse ingere depois.
 * GET  /api/pedidos               { ok, pedidos: { [dataset]: n } }
 * POST /api/pedidos { dataset }   registra um pedido
 */
const PREFIX = "pedidos/";
const ID = /^[a-z0-9][a-z0-9-]{1,120}$/;
const itens = (catalogo as { itens: { id: string; s?: unknown[] }[] }).itens;
const pedivel = new Set(itens.filter((i) => !i.s?.length).map((i) => i.id));

let cache: { at: number; pedidos: Promise<Record<string, number>> } | null = null;
const TTL_MS = 10 * 60 * 1000;

async function contar(): Promise<Record<string, number>> {
  const { list } = await import("@vercel/blob");
  const out: Record<string, number> = {};
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await list({ prefix: PREFIX, cursor, limit: 1000 });
    for (const b of r.blobs) {
      const id = b.pathname.slice(PREFIX.length).split("/")[0];
      if (pedivel.has(id)) out[id] = (out[id] ?? 0) + 1;
    }
    if (!r.hasMore || !r.cursor) break;
    cursor = r.cursor;
  }
  return out;
}

function pedidos(): Promise<Record<string, number>> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    const p = contar();
    cache = { at: Date.now(), pedidos: p };
    p.catch(() => {
      cache = null;
    });
  }
  return cache.pedidos;
}

const semBlob = () => !process.env.BLOB_READ_WRITE_TOKEN;

export async function GET(req: Request) {
  const t = translator(langFromHeaders(req.headers));
  await connection();
  if (rateLimited(`pedidos-get:${clientIp(req)}`, 60)) return jsonError(429, t("Muitas consultas."));
  if (semBlob()) return Response.json({ ok: true, pedidos: {}, indisponivel: true });
  try {
    return Response.json({ ok: true, pedidos: await pedidos() }, { headers: { "cache-control": "public, max-age=300" } });
  } catch {
    return jsonError(503, t("Não foi possível ler a fila de pedidos."));
  }
}

export async function POST(req: Request) {
  const t = translator(langFromHeaders(req.headers));
  await connection();
  if (!sameOrigin(req)) return jsonError(403, t("Origem não permitida."));
  if (rateLimited(`pedidos-post:${clientIp(req)}`, 10)) return jsonError(429, t("Muitos pedidos em pouco tempo."));
  const raw = await req.text();
  if (raw.length > 500) return jsonError(413, t("Pedido grande demais."));
  let dataset: unknown;
  try {
    dataset = (JSON.parse(raw) as { dataset?: unknown }).dataset;
  } catch {
    return jsonError(400, t("Pedido inválido."));
  }
  if (typeof dataset !== "string" || !ID.test(dataset)) return jsonError(400, t("Dataset inválido."));
  if (!pedivel.has(dataset)) return jsonError(400, t("Esse dataset não está no catálogo ou já pode entrar num estudo."));
  if (semBlob()) return jsonError(503, t("A fila de pedidos não está configurada neste ambiente."));
  try {
    const { put } = await import("@vercel/blob");
    const em = new Date().toISOString();
    await put(`${PREFIX}${dataset}/${em.replace(/[:.]/g, "-")}.json`, JSON.stringify({ dataset, em }), {
      access: "private",
      addRandomSuffix: true,
      contentType: "application/json",
    });
    if (cache) {
      const atual = await cache.pedidos.catch(() => null);
      if (atual) atual[dataset] = (atual[dataset] ?? 0) + 1;
    }
    return Response.json({ ok: true });
  } catch {
    return jsonError(503, t("Não foi possível registrar o pedido."));
  }
}
