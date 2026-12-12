import "server-only";

/**
 * Orçamento do chat (estudo de jornada, fase A).
 *
 * - Gasto diário global: lido da própria OpenRouter (`usage_daily` da chave), sem serviço extra.
 *   Passou de DAILY_BUDGET_USD, os modelos pagos saem da lista e o chat segue só com os gratuitos.
 *   O teto da chave na OpenRouter continua como última barreira.
 * - Cota diária por IP: na memória da instância. É uma barreira contra uso repetitivo, não uma
 *   cota global; uma cota persistente exige um armazenamento compartilhado (decisão pendente).
 */

const DEFAULT_DAILY_BUDGET_USD = 0.25;
const USAGE_TTL_MS = 60_000;
export const QUESTIONS_PER_IP_PER_DAY = 100;

let cached: { at: number; usageDaily: number | null } | null = null;

export function dailyBudgetUsd(): number {
  const v = Number(process.env.DAILY_BUDGET_USD);
  return Number.isFinite(v) && v >= 0 ? v : DEFAULT_DAILY_BUDGET_USD;
}

async function usageDaily(): Promise<number | null> {
  if (cached && Date.now() - cached.at < USAGE_TTL_MS) return cached.usageDaily;
  const key = process.env.OPENROUTER_APIKEY?.trim();
  let value: number | null = null;
  if (key) {
    try {
      const res = await fetch("https://openrouter.ai/api/v1/key", {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(3_000),
      });
      const data = (await res.json()) as { data?: { usage_daily?: number } };
      value = typeof data.data?.usage_daily === "number" ? data.data.usage_daily : null;
    } catch {
      value = null;
    }
  }
  cached = { at: Date.now(), usageDaily: value };
  return value;
}

/** Os modelos pagos podem ser usados agora? Sem leitura do gasto, sim: o teto da chave segura. */
export async function paidAllowed(): Promise<boolean> {
  const used = await usageDaily();
  return used === null || used < dailyBudgetUsd();
}

const daily = new Map<string, { day: string; n: number }>();

/** Conta uma pergunta do IP no dia (UTC); true quando passou da cota. */
export function overDailyQuota(ip: string, max = QUESTIONS_PER_IP_PER_DAY): boolean {
  const day = new Date().toISOString().slice(0, 10);
  const cur = daily.get(ip);
  const next = cur && cur.day === day ? { day, n: cur.n + 1 } : { day, n: 1 };
  daily.set(ip, next);
  if (daily.size > 10_000) for (const [k, v] of daily) if (v.day !== day) daily.delete(k);
  return next.n > max;
}
