/**
 * Roteamento entre passos do agente, decidido no servidor a partir dos resultados das
 * ferramentas (não do texto do modelo):
 * - triagem "estudo"  -> o próximo passo é obrigatoriamente analysis_plan;
 * - plano montado      -> o modelo só escreve, nada é executado antes da aprovação;
 * - "reformular" ou "inviável" -> o modelo só escreve; não responde à pergunta original;
 * - "direto"           -> ferramentas de consulta, sem plano;
 * - sem triagem ainda  -> a triagem é o primeiro passo de toda pergunta (PRD seção 7); antes
 *   dela o modelo só pode consultar o catálogo, uma vez;
 * - "direto" com MAX_QUERIES_PER_TURN consultas SQL feitas -> sem novas consultas: o modelo
 *   responde com o que tem (consultas de conferência custam uma chamada ao modelo cada).
 */

export type StepLike = { toolResults: { toolName: string; output: unknown }[] };

export type StepRoute =
  | { kind: "free" }
  | { kind: "force"; toolName: string }
  | { kind: "text_only" }
  | { kind: "no_plan" }
  | { kind: "no_more_queries" }
  | { kind: "triage_first"; tools: string[] };

/** Passos por turno. O último é reservado ao texto: o modelo comenta o que já obteve. */
export const MAX_STEPS = 8;
/** Consultas SQL livres por turno. Conferências cabem na mesma consulta. */
export const MAX_QUERIES_PER_TURN = 3;
/** Ferramentas de consulta sobre as colunas dos datasets, contadas no limite acima. */
export const QUERY_TOOLS = new Set(["run_query", "query_data"]);

export function routeNextStep(steps: StepLike[]): StepRoute {
  if (steps.length >= MAX_STEPS - 1) return { kind: "text_only" };
  const results = steps.flatMap((s) => s.toolResults);
  let triageAt = -1;
  for (let i = results.length - 1; i >= 0; i--) {
    if (results[i].toolName === "triage_verdict") {
      triageAt = i;
      break;
    }
  }
  if (triageAt < 0) {
    return results.length === 0
      ? { kind: "triage_first", tools: ["triage_verdict", "describe_catalog"] }
      : { kind: "force", toolName: "triage_verdict" };
  }
  const verdict = (results[triageAt].output as { verdict?: string } | null)?.verdict;
  const after = results.slice(triageAt + 1);
  if (verdict === "estudo") {
    return after.some((r) => r.toolName === "analysis_plan") ? { kind: "text_only" } : { kind: "force", toolName: "analysis_plan" };
  }
  if (verdict === "reformular" || verdict === "inviavel") return { kind: "text_only" };
  if (after.filter((r) => QUERY_TOOLS.has(r.toolName)).length >= MAX_QUERIES_PER_TURN) return { kind: "no_more_queries" };
  return { kind: "no_plan" };
}
