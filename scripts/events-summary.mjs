// Resumo dos eventos de produto (Roadmap P1-10) a partir de logs exportados: uma linha JSON por
// evento, como sai de `vercel logs` ou da exportação do painel. Sem rede e sem modelo.
//   node --experimental-strip-types scripts/events-summary.mjs logs.txt [mais.txt] > resumo.json
//   vercel logs <deploy> | node --experimental-strip-types scripts/events-summary.mjs -
// Com DAILY_BUDGET_USD definido, sai com código 2 quando o gasto passar de 80% do orçamento.
import { readFileSync } from "node:fs";

import { summarizeEvents } from "../lib/events.ts";

const files = process.argv.slice(2);
if (!files.length) {
  console.error("uso: events-summary.mjs <arquivo|-> [...]");
  process.exit(1);
}
const lines = files.flatMap((f) => readFileSync(f === "-" ? 0 : f, "utf8").split(/\r?\n/));
const summary = summarizeEvents(lines);
console.log(JSON.stringify(summary, null, 2));
const budget = Number(process.env.DAILY_BUDGET_USD);
if (budget > 0 && summary.costUsd > 0.8 * budget) {
  console.error(`gasto de US$ ${summary.costUsd} passou de 80% do orçamento diário (US$ ${budget})`);
  process.exit(2);
}
