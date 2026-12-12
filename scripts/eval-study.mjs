// Fluxo completo do Analista contra um deploy (Roadmap Fase 5): pergunta -> triagem -> plano
// -> prévia -> execução aprovada, para as perguntas de estudo de eval/questions.yml.
//   node scripts/eval-study.mjs [BASE_URL]
// Grava o detalhe em eval/results/study-<data>.json. Usa a cota da OpenRouter (uma pergunta por estudo).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const base = (process.argv.slice(2).find((a) => /^https?:/.test(a)) ?? "https://toronto-data-insights.vercel.app").replace(/\/$/, "");
const headers = { "content-type": "application/json", origin: base };

const questions = [];
let cur = null;
for (const line of readFileSync("eval/questions.yml", "utf8").split("\n")) {
  const m = line.replace(/\s+#.*$/, "").match(/^(-\s+|\s+)(\w+):\s*(.*)$/);
  if (!m) continue;
  if (m[1].startsWith("-")) questions.push((cur = {}));
  cur[m[2]] = m[3].trim().replace(/^"|"$/g, "");
}
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
const studies = questions.filter((q) => !only || only.includes(q.id)).filter((q) => /^\[?estudo\]?$/.test(q.expect_verdict ?? ""));

async function plan(question) {
  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({ messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: question }] }] }),
  });
  if (!res.ok) return { error: `chat HTTP ${res.status}` };
  let out = null;
  let verdict = null;
  const names = new Map();
  for (const line of (await res.text()).split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const c = JSON.parse(line.slice(6));
    if (c.type === "tool-input-available") names.set(c.toolCallId, c.toolName);
    if (c.type === "tool-output-available" && names.get(c.toolCallId) === "triage_verdict") verdict = c.output.verdict;
    if (c.type === "tool-output-available" && names.get(c.toolCallId) === "analysis_plan") out = c.output;
  }
  return { verdict, plan: out };
}

async function study(spec, mode, approved) {
  const t = Date.now();
  const res = await fetch(`${base}/api/study`, { method: "POST", headers, body: JSON.stringify({ spec, mode, approved }) });
  const json = await res.json();
  return { ok: res.ok && json.ok, error: json.error, result: json.result, ms: Date.now() - t };
}

function summary(r) {
  if (!r?.ok) return `erro: ${r?.error}`;
  const x = r.result;
  const s = {
    co_occurrence: () => `pares ${x.co?.observed}, esperado ${x.co?.expected}, razão ${x.co?.lift}${x.co?.chanceRange ? ` (acaso ${x.co.chanceRange.join(" a ")})` : ""}`,
    lead_lag: () => `melhor defasagem ${x.lag?.bestLag} (r ${x.lag?.bestR}), ${x.lag?.units} unidades`,
    correlate: () => `rho ${x.corr?.rho}${x.corr?.interval ? ` [${x.corr.interval.join(", ")}]` : ""}, n ${x.corr?.n}`,
    anomalies: () => `${x.anom?.flagged} de ${x.anom?.tested} acima de 3 desvios`,
    descriptive: () => `${x.desc?.items.length} unidades`,
  }[x.method]();
  return `${s}${x.warnings.length ? ` · aviso: ${x.warnings[0].slice(0, 60)}` : ""} · ${(r.ms / 1000).toFixed(1)} s`;
}

const results = [];
for (const q of studies) {
  const p = await plan(q.question);
  const row = { id: q.id, question: q.question, verdict: p.verdict, plan: p.plan ? { method: p.plan.method, spec: p.plan.spec, cost: p.plan.cost } : null };
  if (p.plan) {
    row.preview = await study(p.plan.spec, "preview");
    if (row.preview.ok && p.plan.cost.withinBudget) {
      row.full = await study(p.plan.spec, "full", { rowsFull: p.plan.cost.rowsFull, dbSecondsFull: p.plan.cost.dbSecondsFull });
    }
  }
  row.complete = Boolean(row.full?.ok);
  results.push(row);
  console.log(`${row.complete ? "OK   " : "FALHA"} ${q.id} ${row.plan?.method ?? p.error ?? `veredito ${p.verdict}`}`);
  if (row.preview) console.log(`      prévia:   ${summary(row.preview)}`);
  if (row.full) console.log(`      completo: ${summary(row.full)}`);
}

const done = results.filter((r) => r.complete).length;
console.log(`\n${done}/${results.length} estudos percorreram triagem -> plano -> prévia -> execução.`);
mkdirSync("eval/results", { recursive: true });
const file = `eval/results/study-${new Date().toISOString().slice(0, 10)}.json`;
writeFileSync(file, JSON.stringify({ base, results }, null, 2));
console.log(`Detalhes em ${file}`);
