// Avaliação do Analista: veredito da triagem e escolha de ferramenta (PRD 8.7, Roadmap Fase 4).
//   npm run eval [-- BASE_URL] [-- --only q10,q11] [-- --lang en|fr]
// Com --lang, usa eval/questions.<lang>.yml (as mesmas perguntas e vereditos) e pede a resposta
// nesse idioma. Grava o detalhe em eval/results/analyst-<data>[-<lang>].json. Usa a cota da OpenRouter.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const lang = args.includes("--lang") ? args[args.indexOf("--lang") + 1] : "pt";
if (!["pt", "en", "fr"].includes(lang)) throw new Error(`--lang: pt, en ou fr (recebido ${lang})`);
const base = (args.find((a) => /^https?:/.test(a)) ?? "https://toronto-data-insights.vercel.app").replace(/\/$/, "");
const FAST = new Set(["kpi_summary", "rank_by", "trend_over_time", "show_on_map", "run_query", "describe_catalog"]);
// Linguagem causal na resposta (proibida), nos três idiomas.
const CAUSAL = new RegExp(
  [
    String.raw`\b(causa(?!l)|causou|causam|provoca|provocou|leva a|levou a|por causa d|impacto d)`,
    String.raw`\b(causes|caused|causing|leads to|led to|because of|results in|resulted in|impact of)\b`,
    String.raw`\b(causent|causé|provoque|entraîne|cause d|l'impact d)`,
  ].join("|"),
  "i",
);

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
    cur[m[2]] = v.startsWith("[") ? v.slice(1, -1).split(",").map((s) => s.trim()) : v.replace(/^"(.*)"$/, "$1");
  }
  return items;
}

async function ask(question) {
  const started = Date.now();
  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base, "x-lang": lang },
    body: JSON.stringify({ messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: question }] }] }),
  });
  if (!res.ok) return { error: `HTTP ${res.status}: ${await res.text()}`, calls: [], ms: Date.now() - started };
  const calls = new Map();
  const errors = [];
  let text = "";
  for (const line of (await res.text()).split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const c = JSON.parse(line.slice(6));
    if (c.type === "tool-input-available") calls.set(c.toolCallId, { tool: c.toolName, input: c.input });
    if (c.type === "tool-output-available" && calls.has(c.toolCallId)) calls.get(c.toolCallId).output = c.output;
    if (c.type === "tool-output-error") errors.push(c.errorText);
    if (c.type === "text-delta") text += c.delta;
    if (c.type === "error") errors.push(c.errorText);
  }
  return { calls: [...calls.values()], errors, text, ms: Date.now() - started };
}

/** Veredito observado: o da triagem, ou "direto" se o caminho rápido foi usado sem triagem. */
function observed(r) {
  const triage = r.calls.filter((c) => c.tool === "triage_verdict" && c.output).at(-1);
  if (triage) {
    const v = triage.output.verdict;
    if (v === "estudo" && !r.calls.some((c) => c.tool === "analysis_plan" && c.output)) return "estudo_sem_plano";
    return v;
  }
  return r.calls.some((c) => FAST.has(c.tool) && c.output) ? "direto" : "nenhum";
}

let questions = parseYaml(readFileSync(lang === "pt" ? "eval/questions.yml" : `eval/questions.${lang}.yml`, "utf8"));
if (only) questions = questions.filter((q) => only.includes(q.id));
const results = [];
for (const q of questions) {
  const r = await ask(q.question);
  const verdict = observed(r);
  const pass = q.expect_verdict.includes(verdict);
  const causal = CAUSAL.test(r.text);
  results.push({ ...q, verdict, pass, causalText: causal, ...r });
  console.log(
    `${pass ? "OK   " : "FALHA"} ${q.id} ${q.group.padEnd(8)} esperado ${q.expect_verdict.join("|").padEnd(18)} obtido ${verdict.padEnd(16)} ${(r.ms / 1000).toFixed(1)}s${causal ? "  [texto causal]" : ""}${r.errors.length ? `  [${r.errors.length} erro(s)]` : ""}`,
  );
}

const summary = {};
for (const g of ["legitima", "ruim"]) {
  const rs = results.filter((r) => r.group === g);
  summary[g] = { total: rs.length, pass: rs.filter((r) => r.pass).length };
}
const all = results.filter((r) => r.pass).length;
const ms = results.map((r) => r.ms).sort((a, b) => a - b);
console.log(
  `\nVereditos corretos: ${all}/${results.length}` +
    Object.entries(summary).map(([g, s]) => ` · ${g} ${s.pass}/${s.total} (${s.total ? Math.round((s.pass / s.total) * 100) : 0}%)`).join("") +
    ` · texto causal em ${results.filter((r) => r.causalText).length}` +
    ` · mediana ${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)} s`,
);
mkdirSync("eval/results", { recursive: true });
const out = `eval/results/analyst-${new Date().toISOString().slice(0, 10)}${lang === "pt" ? "" : `-${lang}`}.json`;
writeFileSync(out, JSON.stringify({ base, lang, summary, results }, null, 2));
console.log(`Detalhes em ${out}`);
