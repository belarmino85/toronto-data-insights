import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";

import { attemptOrder, enforcesTool, generateWithToolCheck, meetsToolChoice, streamWithToolCheck, type Attempt } from "../lib/llm_retry.ts";

const finish = { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: {} } as unknown as LanguageModelV4StreamPart;
const textOnly = [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Vou fazer a triagem." }, { type: "text-end", id: "t" }, finish] as LanguageModelV4StreamPart[];
const toolCall = (name: string) => [{ type: "tool-call", toolCallId: "c1", toolName: name, input: "{}" }, finish] as LanguageModelV4StreamPart[];

function streamOf(parts: LanguageModelV4StreamPart[]) {
  return new ReadableStream<LanguageModelV4StreamPart>({
    start(c) {
      for (const p of parts) c.enqueue(p);
      c.close();
    },
  });
}

/** Tentativas simuladas: cada uma devolve as partes dadas ou lança o erro; conta as chamadas. */
function attempts(spec: { key: string; parts?: LanguageModelV4StreamPart[]; error?: string }[]) {
  const calls: string[] = [];
  const list = spec.map((s) => ({
    key: s.key,
    run: async () => {
      calls.push(s.key);
      if (s.error) throw new Error(s.error);
      return { stream: streamOf(s.parts!) };
    },
  })) as Attempt<Awaited<ReturnType<typeof streamWithToolCheck>>>[];
  return { list, calls };
}

async function read(stream: ReadableStream<LanguageModelV4StreamPart>) {
  const out: LanguageModelV4StreamPart[] = [];
  const r = stream.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) return out;
    out.push(value);
  }
}

const triage = { type: "tool" as const, toolName: "triage_verdict" };

describe("ferramenta obrigatória", () => {
  it("só confere quando a ferramenta é exigida", () => {
    assert.equal(enforcesTool(undefined), false);
    assert.equal(enforcesTool({ type: "auto" }), false);
    assert.equal(enforcesTool({ type: "none" }), false);
    assert.equal(enforcesTool({ type: "required" }), true);
    assert.equal(enforcesTool(triage), true);
    assert.equal(meetsToolChoice({ type: "required" }, []), false);
    assert.equal(meetsToolChoice({ type: "required" }, ["x"]), true);
    assert.equal(meetsToolChoice(triage, ["describe_catalog"]), false);
    assert.equal(meetsToolChoice(triage, ["triage_verdict"]), true);
  });

  it("ordem: o primeiro grupo duas vezes e depois todos os seguintes", () => {
    assert.deepEqual(attemptOrder(["a", "b", "c"]), ["a", "a", "b", "c"]);
    assert.deepEqual(attemptOrder(["a"]), ["a", "a"]);
    assert.deepEqual(attemptOrder([]), []);
  });

  it("erros não gastam tentativas: modelo fora do catálogo e pago sem crédito chegam aos gratuitos", async () => {
    const { list, calls } = attempts([
      { key: "removido:free", error: "This model is unavailable for free" },
      { key: "removido:free", parts: toolCall("triage_verdict") },
      { key: "pago", error: "This request requires more credits" },
      { key: "gratuitos", parts: toolCall("triage_verdict") },
    ]);
    const r = await streamWithToolCheck(list, triage);
    assert.deepEqual(calls, ["removido:free", "pago", "gratuitos"]);
    assert.equal((await read(r.stream))[0].type, "tool-call");
  });

  it("o teto vale para respostas sem a ferramenta, não para grupos", async () => {
    const { list, calls } = attempts([
      { key: "a", parts: textOnly },
      { key: "a", parts: textOnly },
      { key: "b", parts: textOnly },
      { key: "c", parts: toolCall("triage_verdict") },
    ]);
    await streamWithToolCheck(list, triage);
    assert.deepEqual(calls, ["a", "a", "b"]);
  });

  it("resposta com a ferramenta segue na primeira tentativa, com as mesmas partes", async () => {
    const { list, calls } = attempts([{ key: "a", parts: toolCall("triage_verdict") }, { key: "a", parts: textOnly }]);
    const r = await streamWithToolCheck(list, triage);
    assert.deepEqual(calls, ["a"]);
    assert.deepEqual(await read(r.stream), toolCall("triage_verdict"));
  });

  it("texto sem a ferramenta: tenta de novo e devolve a resposta que a chamou", async () => {
    const logs: string[] = [];
    const { list, calls } = attempts([
      { key: "a", parts: textOnly },
      { key: "a", parts: toolCall("describe_catalog") },
      { key: "b", parts: toolCall("triage_verdict") },
    ]);
    const r = await streamWithToolCheck(list, triage, { log: (n, why) => logs.push(`${n}:${why}`) });
    assert.deepEqual(calls, ["a", "a", "b"]);
    assert.equal((await read(r.stream))[0].type, "tool-call");
    assert.deepEqual(logs, ["1:sem a ferramenta exigida", "2:sem a ferramenta exigida"]);
  });

  it("grupo com erro não é repetido; segue para o próximo", async () => {
    const { list, calls } = attempts([
      { key: "a", error: "429 rate limit" },
      { key: "a", parts: toolCall("triage_verdict") },
      { key: "b", parts: toolCall("triage_verdict") },
    ]);
    await streamWithToolCheck(list, triage);
    assert.deepEqual(calls, ["a", "b"]);
  });

  it("nenhuma atende: devolve a última resposta (o SDK acusa o erro); nenhuma respondeu: relança", async () => {
    const { list } = attempts([{ key: "a", parts: textOnly }, { key: "b", parts: toolCall("outra") }]);
    const r = await streamWithToolCheck(list, triage);
    assert.deepEqual(await read(r.stream), toolCall("outra"));
    const falhas = attempts([{ key: "a", error: "fora do ar" }, { key: "b", error: "429" }]);
    await assert.rejects(streamWithToolCheck(falhas.list, triage), /429/);
  });

  it("pedido cancelado não faz novas tentativas", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const { list, calls } = attempts([{ key: "a", parts: toolCall("triage_verdict") }]);
    await assert.rejects(streamWithToolCheck(list, triage, { signal: ctl.signal }));
    assert.deepEqual(calls, []);
  });

  it("sem streaming: mesma regra sobre o conteúdo", async () => {
    const calls: string[] = [];
    const mk = (key: string, content: unknown[]) => ({
      key,
      run: async () => {
        calls.push(key);
        return { content } as never;
      },
    });
    const r = await generateWithToolCheck(
      [mk("a", [{ type: "text", text: "oi" }]), mk("a", [{ type: "tool-call", toolCallId: "1", toolName: "analysis_plan", input: "{}" }])],
      { type: "tool", toolName: "analysis_plan" },
    );
    assert.deepEqual(calls, ["a", "a"]);
    assert.equal((r.content[0] as { type: string }).type, "tool-call");
  });
});
