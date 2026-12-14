// Avaliação das perguntas de consulta direta contra um deploy (Fase 3).
//   node scripts/eval-chat.mjs [BASE_URL] [eval/direct_questions.yml]
// Para cada pergunta, chama /api/chat e confere se a ferramenta e o dataset esperados foram
// usados. Grava o resultado em eval/results/direct-<data>.json.
// expect_list: campos da entrada que precisam vir como lista não vazia (ex.: wards).
// forbid_input: campos que nenhuma chamada da pergunta pode usar (ex.: normalize numa pergunta
// de contagem); "none" conta como ausente.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const base = (process.argv[2] ?? "https://toronto-data-insights.vercel.app").replace(/\/$/, "");
const file = process.argv[3] ?? "eval/direct_questions.yml";

// YAML simples deste arquivo: lista de itens com chaves escalares, listas [..] e mapas {..}.
function parseYaml(text) {
  const items = [];
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "");
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const m = line.match(/^(-\s+|\s+)(\w+):\s*(.*)$/);
    if (!m) continue;
    if (m[1].startsWith("-")) items.push((cur = {}));
    const v = m[3].trim();
    cur[m[2]] = v.startsWith("[")
      ? v.slice(1, -1).split(",").map((s) => s.trim())
      : v.startsWith("{")
        ? Object.fromEntries(v.slice(1, -1).split(",").map((kv) => kv.split(":").map((s) => s.trim())))
        : v;
  }
  return items;
}

async function ask(question) {
  const started = Date.now();
  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: question }] }],
    }),
  });
  if (!res.ok) return { error: `HTTP ${res.status}: ${await res.text()}`, ms: Date.now() - started };
  const calls = [];
  const errors = [];
  let text = "";
  for (const line of (await res.text()).split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const chunk = JSON.parse(line.slice(6));
    if (chunk.type === "tool-input-available") calls.push({ id: chunk.toolCallId, tool: chunk.toolName, input: chunk.input });
    if (chunk.type === "tool-output-error") errors.push(chunk.errorText);
    if (chunk.type === "text-delta") text += chunk.delta;
    if (chunk.type === "error") errors.push(chunk.errorText);
  }
  return { calls, errors, text, ms: Date.now() - started };
}

const results = [];
for (const q of parseYaml(readFileSync(file, "utf8"))) {
  const r = await ask(q.question);
  const hit = (r.calls ?? []).find(
    (c) =>
      q.expect_tool.includes(c.tool) &&
      (c.tool === "run_query" || !q.expect_dataset || c.input?.dataset === q.expect_dataset) &&
      Object.entries(q.expect_input ?? {}).every(([k, v]) => String(c.input?.[k]) === v) &&
      (q.expect_list ?? []).every((k) => Array.isArray(c.input?.[k]) && c.input[k].length > 0),
  );
  const forbidden = (r.calls ?? []).some((c) => (q.forbid_input ?? []).some((k) => c.input?.[k] !== undefined && c.input[k] !== "none"));
  const pass = Boolean(hit) && !forbidden;
  results.push({ id: q.id, question: q.question, pass, ...r });
  console.log(`${pass ? "OK   " : "FALHA"} ${q.id} ${(r.ms / 1000).toFixed(1)}s  ${(r.calls ?? []).map((c) => c.tool).join(", ") || r.error || "(nenhuma ferramenta)"}`);
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} perguntas com a ferramenta esperada.`);
mkdirSync("eval/results", { recursive: true });
const out = `eval/results/direct-${new Date().toISOString().slice(0, 10)}.json`;
writeFileSync(out, JSON.stringify({ base, passed, total: results.length, results }, null, 2));
console.log(`Detalhes em ${out}`);
