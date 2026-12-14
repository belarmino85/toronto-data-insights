import { connection } from "next/server";

import { getCatalogFor, type DatasetInfo } from "@/lib/catalog";
import { QueryTimeoutError, runReadOnlyQuery } from "@/lib/db/connection";
import { cachedQuery } from "@/lib/db/cache";
import { resolveDbSource } from "@/lib/db/source";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { csvField, fileName, type Cell } from "@/lib/notebook";
import dicionario from "@/public/dicionario.json";
import {
  CSV_ROWS,
  HIST_BINS,
  TableError,
  buildCsvQuery,
  buildHistogramQuery,
  buildProfileQueries,
  buildRecordQuery,
  buildTableQueries,
  parseTableSpec,
  tableColumns,
} from "@/lib/queries/tabela";
import { langFromHeaders, translator } from "@/lib/i18n";

/**
 * Dados brutos de uma fonte do estudo (aba Dados), sem LLM e só leitura:
 * POST /api/tabela { spec }                       página filtrada, contagem e dicionário das colunas
 * POST /api/tabela { spec, perfil: "coluna" }     perfil da coluna sob o filtro atual
 * POST /api/tabela { spec, csv: true }            CSV das linhas filtradas (até 10 mil)
 * POST /api/tabela { spec, registro: "chave" }     um registro inteiro (texto sem corte), para a ficha
 * A ficha é validada contra o catálogo e o SQL é montado no servidor (lib/queries/tabela.ts).
 */
const MAX_BODY_BYTES = 30_000;

type Body = { spec?: { dataset?: unknown }; perfil?: unknown; csv?: unknown; registro?: unknown };

function datasetInfo(d: DatasetInfo) {
  const shown = new Set(tableColumns(d).map((c) => c.name));
  return {
    name: d.name,
    title: d.title,
    description: d.description,
    origin: d.origin ?? "curated",
    role: d.role,
    rowCount: d.rowCount,
    tMin: d.tMin,
    tMax: d.tMax,
    granularity: d.granularity,
    located: d.strategy !== "none",
    spatialCoverage: d.spatialCoverage,
    temporalCoverage: d.temporalCoverage,
    refresh: d.refresh,
    notes: d.notes,
    axes: Boolean(d.idColumn),
    hidden: Object.keys(d.columnTypes).filter((c) => !shown.has(c) && !c.startsWith("_")),
  };
}

/** Notas das colunas no portal de dados abertos (rotina diária do catálogo), para as fontes automáticas. */
const PORTAL = (dicionario as { fontes: Record<string, Record<string, string>> }).fontes;
const norm = (c: string) => c.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

function columnInfo(d: DatasetInfo) {
  const portal = PORTAL[d.name] ?? {};
  return tableColumns(d).map((c) => {
    const info = d.columns[c.name];
    const note = info?.description ? null : (portal[norm(c.name)] ?? null);
    return {
      ...c,
      description: info?.description ?? note,
      descriptionSource: info?.description ? "catalogo" : note ? "portal" : null,
      unit: info?.unit ?? null,
      caveat: info?.caveat ?? null,
      values: info?.values ?? null,
      coverage: d.columnCoverage?.[c.name] ?? null,
    };
  });
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function POST(req: Request) {
  const lang = langFromHeaders(req.headers);
  const t = translator(lang);
  await connection();
  if (!sameOrigin(req)) return jsonError(403, t("Origem não permitida."));
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, t("Ficha grande demais."));
  let body: Body;
  try {
    body = JSON.parse(raw) as Body;
  } catch {
    return jsonError(400, t("Corpo inválido."));
  }
  const ip = clientIp(req);
  const kind = body.csv ? "csv" : typeof body.perfil === "string" ? "perfil" : typeof body.registro === "string" ? "registro" : "pagina";
  if (rateLimited(`tabela-${kind}:${ip}`, kind === "csv" ? 10 : kind === "perfil" ? 60 : 120)) {
    return jsonError(429, kind === "csv" ? t("Muitas exportações em pouco tempo.") : t("Muitas consultas em pouco tempo."));
  }
  const name = body.spec?.dataset;
  if (typeof name !== "string" || !/^[a-z0-9_]{1,80}$/.test(name)) return jsonError(400, t("Fonte inválida."));

  try {
    const catalog = await getCatalogFor([name], lang);
    const d = catalog.datasets.find((x) => x.name === name);
    if (!d) return jsonError(404, t("Fonte desconhecida."));
    const spec = parseTableSpec(body.spec, d);

    if (kind === "csv") {
      const q = buildCsvQuery(spec, d);
      const r = await runReadOnlyQuery(q.sql, { params: q.params, maxRows: CSV_ROWS });
      const lines = [q.columns.map((c) => csvField(c)).join(",")];
      for (const row of r.rows) lines.push(q.columns.map((c) => csvField((row[c] ?? null) as Cell)).join(","));
      return new Response(`﻿${lines.join("\r\n")}\r\n`, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${fileName(d.name, "csv")}"`,
          "x-linhas": String(r.rows.length),
          "x-truncado": r.truncated ? "1" : "0",
          "cache-control": "no-store",
        },
      });
    }

    if (kind === "registro") {
      const q = buildRecordQuery(d, String(body.registro));
      const r = await runReadOnlyQuery(q.sql, { params: q.params, maxRows: 1 });
      if (!r.rows.length) return jsonError(404, t("Registro não encontrado."));
      return Response.json({ ok: true, registro: r.rows[0] });
    }

    if (kind === "perfil") {
      const column = String(body.perfil);
      const p = buildProfileQueries(spec, d, column);
      const stats = (await cachedQuery(p.stats.sql, { params: p.stats.params, maxRows: 1 })).rows[0] ?? {};
      const top = p.top ? (await cachedQuery(p.top.sql, { params: p.top.params, maxRows: 8 })).rows.map((r) => ({ valor: String(r.valor), n: Number(r.n) })) : null;
      let histograma: { de: number; ate: number; n: number }[] | null = null;
      const min = num(stats.min);
      const max = num(stats.max);
      if (p.kind === "num" && min !== null && max !== null && max > min) {
        const h = buildHistogramQuery(spec, d, column, min, max);
        const bins = (await cachedQuery(h.sql, { params: h.params, maxRows: HIST_BINS })).rows;
        const w = (max - min) / HIST_BINS;
        histograma = Array.from({ length: HIST_BINS }, (_, i) => ({ de: min + i * w, ate: min + (i + 1) * w, n: Number(bins.find((b) => Number(b.faixa) === i)?.n ?? 0) }));
      }
      return Response.json({ ok: true, perfil: { column, kind: p.kind, stats, top, histograma } });
    }

    const q = buildTableQueries(spec, d);
    const page = await cachedQuery(q.page.sql, { params: q.page.params, maxRows: spec.limit });
    const count = await cachedQuery(q.count.sql, { params: q.count.params, maxRows: 1 });
    // Versão do banco: a seleção salva guarda a versão em que foi contada (lib/study/selecao.ts).
    const { version: dataVersion } = await resolveDbSource();
    return Response.json({
      dataVersion,
      ok: true,
      fonte: datasetInfo(d),
      colunas: columnInfo(d),
      visiveis: q.columns.map((c) => c.name),
      linhas: page.rows,
      total: Number(count.rows[0]?.n ?? 0),
      offset: spec.offset,
      ms: page.elapsedMs + count.elapsedMs,
      sql: q.page.sql,
      params: q.page.params,
    });
  } catch (error) {
    if (error instanceof TableError) return jsonError(400, error.in(lang));
    if (error instanceof QueryTimeoutError) return jsonError(504, t("A consulta passou do tempo máximo. Filtre mais ou ordene por menos colunas."));
    const message = error instanceof Error ? error.message : String(error);
    return jsonError(/Data inválida/.test(message) ? 400 : 500, message);
  }
}
