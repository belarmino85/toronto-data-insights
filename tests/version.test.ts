// Versão dos dados (P0-03): troca de base sem reiniciar a instância e carimbo nas saídas.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { entryFromTool, toMarkdown } from "../lib/notebook.ts";
import { withDataVersion } from "../lib/tools/data_version.ts";
import { SourceTracker, urlFor, versionDate, versionLabel, type DbSourceInfo, type Pointer } from "../lib/db/version.ts";

const info = (pathname: string): DbSourceInfo => ({
  mode: "blob",
  path: `/tmp/${pathname.split("/").pop()}`,
  pathname,
  downloadMs: 0,
  bytes: 1,
  version: versionLabel(pathname),
  publishedAt: null,
});

function setup(opts: { failFetch?: boolean } = {}) {
  let now = 0;
  let pointer: Pointer = { pathname: "db/toronto-a.duckdb", bytes: 1, publishedAt: null };
  const calls = { latest: 0, fetch: 0, switches: [] as string[], errors: 0 };
  const tracker = new SourceTracker({
    initial: async () => info(pointer.pathname),
    latest: async () => {
      calls.latest++;
      return pointer;
    },
    fetch: async (p) => {
      calls.fetch++;
      if (opts.failFetch) throw new Error("sem espaço");
      return info(p.pathname);
    },
    onSwitch: (prev, next) => calls.switches.push(`${prev.version}->${next.version}`),
    onError: () => calls.errors++,
    now: () => now,
    intervalMs: 1000,
  });
  return {
    tracker,
    calls,
    advance: (ms: number) => (now += ms),
    publish: (pathname: string) => (pointer = { ...pointer, pathname }),
  };
}

describe("banco por URL pública", () => {
  const base = "https://huggingface.co/datasets/exemplo/banco/resolve/main/";
  it("monta o endereço do arquivo a partir da base, com ou sem barra final", () => {
    assert.equal(urlFor(base, "db/current.json"), `${base}db/current.json`);
    assert.equal(urlFor(base.slice(0, -1), "db/toronto-20261213T1942-9f552dccc7af.duckdb"), `${base}db/toronto-20261213T1942-9f552dccc7af.duckdb`);
  });
  it("recusa caminho fora da pasta db ou que suba de pasta", () => {
    for (const p of ["../segredo", "db/../x.duckdb", "https://outro.site/x.duckdb", "/db/x.duckdb", "db/sub/x.duckdb"]) {
      assert.throws(() => urlFor(base, p), /inválido/);
    }
  });
});

describe("versão do banco", () => {
  it("rótulo da versão é o nome do arquivo sem extensão", () => {
    assert.equal(versionLabel("db/toronto-20261201T0300-ab12cd34ef56.duckdb"), "toronto-20261201T0300-ab12cd34ef56");
    assert.equal(versionLabel("D:\\dados\\toronto.duckdb"), "toronto");
    assert.equal(versionDate("toronto-20261201T0300-ab12cd34ef56"), "2026-12-01");
    assert.equal(versionDate("toronto"), null);
    assert.equal(versionDate(undefined), null);
  });

  it("só relê o ponteiro depois do intervalo e troca quando ele muda", async () => {
    const s = setup();
    assert.equal((await s.tracker.get()).version, "toronto-a");
    await s.tracker.get();
    assert.equal(s.calls.latest, 0, "dentro do intervalo não relê");
    s.advance(1000);
    assert.equal(await s.tracker.refresh(), false, "ponteiro igual: nada muda");
    assert.equal(s.calls.fetch, 0);
    s.publish("db/toronto-b.duckdb");
    s.advance(1000);
    await s.tracker.get(); // dispara a conferência em segundo plano e devolve a versão atual
    await s.tracker.refresh(); // espera a conferência em curso
    assert.equal((await s.tracker.get()).version, "toronto-b");
    assert.deepEqual(s.calls.switches, ["toronto-a->toronto-b"]);
  });

  it("falha no download mantém a versão atual e espera o próximo intervalo", async () => {
    const s = setup({ failFetch: true });
    await s.tracker.get();
    s.publish("db/toronto-b.duckdb");
    s.advance(1000);
    assert.equal(await s.tracker.refresh(), false);
    assert.equal((await s.tracker.get()).version, "toronto-a");
    assert.equal(s.calls.errors, 1);
    const before = s.calls.latest;
    await s.tracker.get();
    assert.equal(s.calls.latest, before, "a tentativa que falhou conta para o intervalo");
  });

  it("sem ponteiro (arquivo local) nunca relê", async () => {
    let n = 0;
    const local = new SourceTracker({ initial: async () => ({ ...info("toronto.duckdb"), mode: "local", pathname: null }), now: () => (n += 10_000_000) });
    await local.get();
    assert.equal((await local.get()).version, "toronto");
  });
});

describe("carimbo da versão nas saídas", () => {
  it("só ferramentas do caderno, só objetos e nunca falhas", async () => {
    const tools = withDataVersion(
      {
        query_data: { execute: async () => ({ rows: [] }) },
        rank_by: { execute: async () => ({ ok: false, error: "x" }) },
        triage_verdict: { execute: async () => ({ verdict: "direto" }) },
        suggest_next_steps: { description: "sem execute" },
      },
      "toronto-b",
    );
    assert.deepEqual(await tools.query_data.execute(), { rows: [], dataVersion: "toronto-b" });
    assert.deepEqual(await tools.rank_by.execute(), { ok: false, error: "x" });
    assert.deepEqual(await tools.triage_verdict.execute(), { verdict: "direto" });
    assert.deepEqual(tools.suggest_next_steps, { description: "sem execute" });
  });

  it("o caderno guarda e exporta a versão", () => {
    const meta = { id: "1", at: "2026-12-13", question: "q", recorte: "Toronto" };
    const e = entryFromTool("run_query", { purpose: "p", columns: ["a"], rows: [{ a: 1 }], sql: "SELECT 1", dataVersion: "toronto-b" }, meta)!;
    assert.equal(e.dataVersion, "toronto-b");
    assert.match(toMarkdown([e], "2026-12-13"), /Versão dos dados: toronto-b/);
    assert.equal(entryFromTool("run_query", { purpose: "p", columns: ["a"], rows: [{ a: 1 }] }, meta)!.dataVersion, undefined);
  });
});
