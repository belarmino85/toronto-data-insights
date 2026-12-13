import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Testes completos feitos na sessão (Roadmap P0-01, achado D-35). Quem testa muitas hipóteses
 * acaba achando alguma "significativa" por acaso; a revisão crítica corrige o valor-p de cada
 * estudo pelos testes anteriores da mesma sessão (Benjamini-Hochberg).
 *
 * Sem estado no servidor: a lista viaja assinada com HMAC, como o resumo da conversa, e vence em
 * 24 h. O cliente pode descartá-la (e começar de zero), mas não pode apagar um teste dela.
 */

export type SessionTests = { v: 1; t: number; tests: { k: string; p: number }[] };

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_SESSION_TESTS = 40;
const MAX_TOKEN = 4000;

const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(payload).digest("base64url");

/** Chave curta do plano: refazer o mesmo estudo não conta como teste novo. */
export function studyKey(spec: unknown): string {
  return createHash("sha256").update(JSON.stringify(spec)).digest("base64url").slice(0, 12);
}

export function emptySession(now = Date.now()): SessionTests {
  return { v: 1, t: now, tests: [] };
}

export function signSession(s: SessionTests, secret: string): string {
  const payload = Buffer.from(JSON.stringify(s), "utf8").toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

export function verifySession(token: unknown, secret: string, now = Date.now()): SessionTests | null {
  if (typeof token !== "string" || token.length > MAX_TOKEN) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(mac(payload, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionTests;
    if (s.v !== 1 || !Array.isArray(s.tests) || typeof s.t !== "number" || now - s.t > SESSION_TTL_MS) return null;
    if (!s.tests.every((x) => typeof x?.k === "string" && typeof x?.p === "number" && x.p >= 0 && x.p <= 1)) return null;
    return s;
  } catch {
    return null;
  }
}

/** Valores-p dos outros testes da sessão (sem o estudo `key`, que pode estar sendo refeito). */
export function previousPValues(s: SessionTests | null, key: string): number[] {
  return (s?.tests ?? []).filter((x) => x.k !== key).map((x) => x.p);
}

/** Registra (ou atualiza) o teste `key`; guarda os mais recentes. */
export function addTest(s: SessionTests | null, key: string, p: number, now = Date.now()): SessionTests {
  const base = s ?? emptySession(now);
  const tests = [...base.tests.filter((x) => x.k !== key), { k: key, p: Math.min(1, Math.max(0, p)) }].slice(-MAX_SESSION_TESTS);
  return { v: 1, t: base.t, tests };
}
