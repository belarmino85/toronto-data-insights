/**
 * Conferência do eval de exatidão (Roadmap P1-09): cada valor do gabarito precisa aparecer entre
 * os números que as ferramentas devolveram na resposta (contagens exatas; taxas com tolerância
 * relativa). Repetida k vezes, a pergunta só passa em pass^k se acertar em todas.
 */

/** Todos os números finitos de uma saída de ferramenta (linhas, KPIs, séries), em profundidade. */
export function numbersIn(value: unknown, out: number[] = [], depth = 0): number[] {
  if (depth > 8) return out;
  if (typeof value === "number") {
    if (Number.isFinite(value)) out.push(value);
  } else if (typeof value === "string") {
    // DuckDB devolve somas grandes como texto ("36093"); só aceita número puro.
    if (/^-?\d+(\.\d+)?$/.test(value.trim())) out.push(Number(value));
  } else if (Array.isArray(value)) {
    for (const v of value) numbersIn(v, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      // SQL, parâmetros e textos de apoio não contam como resultado.
      if (k === "sql" || k === "params" || k === "caveats" || k === "treatments" || k === "spec") continue;
      numbersIn(v, out, depth + 1);
    }
  }
  return out;
}

export function matches(expected: number, observed: number, tolerance: number): boolean {
  if (tolerance <= 0) return Math.abs(expected - observed) < 1e-9;
  return Math.abs(expected - observed) <= tolerance * Math.max(Math.abs(expected), 1e-12);
}

export type GoldenCheck = { pass: boolean; missing: number[] };

export function checkGolden(expected: (number | null)[], observed: number[], tolerance: number): GoldenCheck {
  const missing = expected.filter((e): e is number => e !== null && !observed.some((o) => matches(e, o, tolerance)));
  return { pass: missing.length === 0, missing };
}

export function quantile(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

export type GoldenRun = { pass: boolean; ms: number; calls: number };

export type GoldenSummary = {
  questions: number;
  /** fração de execuções certas */
  accuracy: number;
  /** fração de perguntas certas em todas as repetições */
  passK: number;
  ms: { p50: number | null; p90: number | null };
  calls: { p50: number | null; p90: number | null };
};

export function summarizeGolden(runs: Record<string, GoldenRun[]>): GoldenSummary {
  const all = Object.values(runs).flat();
  const ids = Object.keys(runs);
  const ms = all.map((r) => r.ms);
  const calls = all.map((r) => r.calls);
  return {
    questions: ids.length,
    accuracy: all.length ? all.filter((r) => r.pass).length / all.length : 0,
    passK: ids.length ? ids.filter((id) => runs[id].length > 0 && runs[id].every((r) => r.pass)).length / ids.length : 0,
    ms: { p50: quantile(ms, 0.5), p90: quantile(ms, 0.9) },
    calls: { p50: quantile(calls, 0.5), p90: quantile(calls, 0.9) },
  };
}
