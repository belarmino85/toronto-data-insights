// Eval de exatidão (Roadmap P1-09): pergunta ao deploy cada item de eval/golden.answers.json,
// k vezes, e confere se os valores do gabarito aparecem nos resultados das ferramentas.
//   node --experimental-strip-types scripts/eval-golden.mjs [BASE_URL] [--runs 3] [--only k01]
// Usa a cota da OpenRouter (perguntas x repetições). Grava eval/results/golden-<data>.json.
// Só vale quando o deploy serve o mesmo banco dos gabaritos (db_sha256_12 no arquivo).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { checkGolden, numbersIn, summarizeGolden } from "../lib/eval/golden.ts";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const base = (args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? "https://toronto-data-insights.vercel.app").replace(/\/$/, "");
const runsPerQuestion = Math.max(1, Number(flag("--runs", "3")));
const only = flag("--only", null);
const golden = JSON.parse(readFileSync("eval/golden.answers.json", "utf8"));

async function ask(question) {
  const started = Date.now();
  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base, "x-lang": "pt" },
    body: JSON.stringify({ messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: question }] }] }),
  });
  if (!res.ok) return { error: `HTTP ${res.status}`, outputs: [], calls: 0, ms: Date.now() - started };
  const outputs = [];
  let calls = 0;
  for (const line of (await res.text()).split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const chunk = JSON.parse(line.slice(6));
    if (chunk.type === "tool-input-available") calls++;
    if (chunk.type === "tool-output-available") outputs.push(chunk.output);
  }
  return { outputs, calls, ms: Date.now() - started };
}

const runs = {};
const detail = [];
for (const q of golden.perguntas) {
  if (only && q.id !== only) continue;
  runs[q.id] = [];
  for (let k = 0; k < runsPerQuestion; k++) {
    const r = await ask(q.pergunta);
    const check = checkGolden(q.valores, numbersIn(r.outputs), q.tolerancia);
    runs[q.id].push({ pass: !r.error && check.pass, ms: r.ms, calls: r.calls });
    detail.push({ id: q.id, run: k + 1, ...check, ms: r.ms, calls: r.calls, error: r.error });
    console.log(`${check.pass && !r.error ? "OK   " : "FALHA"} ${q.id}#${k + 1} ${(r.ms / 1000).toFixed(1)}s ${r.error ?? (check.missing.length ? `faltou ${check.missing.join(", ")}` : "")}`);
  }
}
const summary = summarizeGolden(runs);
console.log(`\nexatidão ${(summary.accuracy * 100).toFixed(0)}% · pass^${runsPerQuestion} ${(summary.passK * 100).toFixed(0)}% · p50 ${summary.ms.p50} ms`);
mkdirSync("eval/results", { recursive: true });
const out = `eval/results/golden-${new Date().toISOString().slice(0, 10)}.json`;
writeFileSync(out, JSON.stringify({ base, db: golden.db_sha256_12, runsPerQuestion, summary, detail }, null, 2));
console.log(`Detalhes em ${out}`);
