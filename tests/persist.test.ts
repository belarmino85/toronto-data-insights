import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CONVERSATION_TTL_MS, fromSaved, researchStep, toSave } from "../lib/chat/persist.ts";

const user = (id: string) => ({ id, role: "user", parts: [{ type: "text", text: `pergunta ${id}` }] });
const bot = (id: string, parts: unknown[] = [{ type: "text", text: "resposta" }]) => ({ id, role: "assistant", parts, metadata: { ctx: "x.y" } });

describe("conversa guardada no navegador", () => {
  it("grava e restaura dentro da validade; vencida ou estranha volta vazia", () => {
    const msgs = [user("1"), bot("2"), user("3"), bot("4")];
    const raw = toSave(msgs, 1000);
    assert.ok(raw);
    assert.deepEqual(fromSaved(raw, 2000), msgs);
    assert.deepEqual(fromSaved(raw, 1000 + CONVERSATION_TTL_MS + 1), [], "venceu com os resumos assinados");
    assert.deepEqual(fromSaved("{nada", 0), []);
    assert.deepEqual(fromSaved(JSON.stringify({ v: 1, t: 0, messages: [{ id: 1, role: "system", parts: [] }] }), 0), []);
  });

  it("corta pelo tamanho sem começar no meio de uma troca", () => {
    const big = "x".repeat(400);
    const msgs = [user("1"), bot("2", [{ type: "text", text: big }]), user("3"), bot("4", [{ type: "text", text: big }])];
    const raw = toSave(msgs, 0, 700);
    assert.ok(raw);
    const kept = fromSaved<{ id: string; role: string; parts: unknown[] }>(raw, 0);
    assert.deepEqual(kept.map((m) => m.id), ["3", "4"]);
    assert.equal(toSave(msgs, 0, 10), null);
  });

  it("etapa do estudo por regras", () => {
    assert.equal(researchStep([user("1"), bot("2")], 0), "descobrir");
    const q = { type: "tool-query_data", input: { dataset: "a" }, output: {} };
    const cross = { type: "tool-query_data", input: { dataset: "a", cross: { dataset: "b" } }, output: {} };
    assert.equal(researchStep([user("1"), bot("2", [q])], 0), "consultar");
    assert.equal(researchStep([user("1"), bot("2", [q, cross])], 0), "cruzar");
    assert.equal(researchStep([user("1"), bot("2", [{ type: "tool-analysis_plan" }])], 0), "testar");
    assert.equal(researchStep([user("1"), bot("2", [q])], 3), "sintetizar");
  });
});
