// Instâncias e arquivos da camada Study (P0-05): nada fecha nem sai do disco com consulta em curso.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LeaseCounter } from "../lib/db/lease.ts";
import { chooseVictims } from "../lib/db/study_sql.ts";

describe("consultas em curso", () => {
  it("ociosa na hora quando não há consulta; espera a última terminar", async () => {
    const c = new LeaseCounter();
    assert.equal(await c.idle(1000), "idle");
    const a = c.acquire();
    const b = c.acquire();
    let state = "aguardando";
    const waiting = c.idle(1000).then((r) => (state = r));
    a();
    a(); // liberar duas vezes não conta duas
    await Promise.resolve();
    assert.equal(state, "aguardando");
    assert.equal(c.inUse, 1);
    b();
    await waiting;
    assert.equal(state, "idle");
  });

  it("consulta presa não segura a instância além do prazo", async () => {
    const c = new LeaseCounter();
    c.acquire();
    assert.equal(await c.idle(10), "timeout");
  });
});

describe("arquivos a remover do disco", () => {
  const files = [
    { path: "a", size: 100, used: 1 },
    { path: "b", size: 100, used: 2 },
    { path: "c", size: 100, used: 3 },
  ];

  it("remove os menos usados até caber, poupando os do pedido", () => {
    assert.deepEqual(chooseVictims(files, new Set(), 300), []);
    assert.deepEqual(chooseVictims(files, new Set(), 250), ["a"]);
    assert.deepEqual(chooseVictims(files, new Set(["a"]), 250), ["b"]);
  });

  it("conta o que ainda vai ser baixado", () => {
    assert.deepEqual(chooseVictims(files, new Set(["c"]), 300, 150), ["a", "b"]);
    assert.deepEqual(chooseVictims(files, new Set(["a", "b", "c"]), 300, 150), [], "nada a remover além do pedido");
  });
});
