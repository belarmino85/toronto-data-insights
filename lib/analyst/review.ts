/**
 * Revisão crítica do resultado de um estudo (PRD seção 8.5, Roadmap P0-01). Regras determinísticas,
 * sem LLM: recebem o plano revalidado e os números do resultado, nunca só a conclusão, e decidem o
 * nível de confiança exibido. A plataforma nunca diz "causa": o nível mais alto é associação.
 *
 * Funções puras, sem banco, para poderem ser testadas com resultados sintéticos.
 */

import type { T } from "../i18n/index.ts";
import { benjaminiHochberg } from "./stats.ts";

export type Level = "Descritivo" | "Associação fraca" | "Associação consistente";

export type CheckStatus = "ok" | "falhou" | "limitado" | "nao_se_aplica";

export type ReviewCheck = { id: string; label: string; status: CheckStatus; detail: string };

export type Review = {
  level: Level;
  /** sentido da associação, quando houver */
  direction: "positiva" | "negativa" | null;
  checks: ReviewCheck[];
  /** por que o nível ficou onde ficou (uma frase por motivo) */
  reasons: string[];
};

/** Só o que a revisão lê do resultado; os tipos completos ficam em study.ts. */
export type ReviewInput = {
  mode: "preview" | "full";
  method: "co_occurrence" | "lead_lag" | "correlate" | "anomalies" | "descriptive";
  spatialUnit: "h3_9" | "ward" | "city" | "centreline";
  normalize: string;
  co?: {
    observed: number;
    lift: number | null;
    chanceRange: [number | null, number | null] | null;
    pValue: number | null;
    unitsWithBoth: number;
    coarser?: { res: number; lift: number | null; chanceRange: [number | null, number | null]; pValue: number | null } | null;
  };
  lag?: { units: number; periods: number; bestLag: number | null; bestR: number | null; bestPValue?: number | null; lags: unknown[] };
  corr?: { rho: number | null; interval: [number | null, number | null] | null; pValue: number | null; n: number; blocks?: number | null };
  anom?: { tested: number; flagged: number };
  /** valores-p dos outros estudos completos da sessão (session.ts) */
  sessionPValues?: number[];
};

/** Valor-p do teste principal do estudo, quando houver (o que entra na conta da sessão). */
export function primaryPValue(r: ReviewInput): number | null {
  if (r.mode !== "full") return null;
  if (r.method === "co_occurrence") return r.co?.pValue ?? null;
  if (r.method === "lead_lag") return r.lag?.bestPValue ?? null;
  if (r.method === "correlate") return r.corr?.pValue ?? null;
  return null;
}

/** Limiares da revisão (PRD 8.5): mínimo para associar e para chamar de consistente. */
export const REVIEW = {
  alpha: 0.05,
  strictAlpha: 0.01,
  co: { minPairs: 30, minUnits: 10, consistentPairs: 100 },
  lag: { minUnits: 5, extraPeriods: 6, consistentUnits: 10 },
  corr: { minUnits: 20, consistentUnits: 50, minBlocks: 20 },
} as const;

export function reviewStudy(r: ReviewInput, t: T): Review {
  const checks: ReviewCheck[] = [];
  const reasons: string[] = [];
  const add = (id: string, label: string, status: CheckStatus, detail: string) => checks.push({ id, label, status, detail });
  const descriptive = (reason: string): Review => ({ level: "Descritivo", direction: null, checks, reasons: [...reasons, reason] });

  if (r.mode === "preview") {
    add("teste", t("Comparação com o acaso"), "nao_se_aplica", t("A prévia não testa contra o acaso."));
    return descriptive(t("Prévia em amostra: só formato e ordem de grandeza."));
  }
  if (r.method === "descriptive") {
    add("teste", t("Comparação com o acaso"), "nao_se_aplica", t("Método descritivo: contagens e taxas, sem teste."));
    return descriptive(t("Método descritivo: não testa associação."));
  }
  if (r.method === "anomalies") {
    const a = r.anom;
    add(
      "multiplas",
      t("Correção para comparações múltiplas"),
      a ? "ok" : "falhou",
      a ? t("{n} de {total} combinações sobrevivem à correção de Benjamini-Hochberg.", { n: a.flagged, total: a.tested }) : "-",
    );
    add("sazonalidade", t("Sazonalidade"), "ok", t("Cada mês é comparado com os 12 anteriores, e o mesmo mês do ano anterior aparece ao lado."));
    return descriptive(t("Anomalias apontam desvios de uma série, não associação entre fontes."));
  }

  // Métodos de associação: amostra, teste contra o acaso, normalização, comparações múltiplas
  let sampleOk = false;
  let sampleStrong = false;
  let p: number | null = null;
  let effectOk = false;
  let direction: Review["direction"] = null;
  let capWeak: string | null = null;

  if (r.method === "co_occurrence" && r.co) {
    const c = r.co;
    sampleOk = c.observed >= REVIEW.co.minPairs && c.unitsWithBoth >= REVIEW.co.minUnits;
    sampleStrong = c.observed >= REVIEW.co.consistentPairs;
    add(
      "amostra",
      t("Amostra mínima"),
      sampleOk ? "ok" : "falhou",
      t("{n} pares em {u} unidades (mínimo {min} pares em {minU} unidades).", { n: c.observed, u: c.unitsWithBoth, min: REVIEW.co.minPairs, minU: REVIEW.co.minUnits }),
    );
    p = c.pValue;
    const hi = c.chanceRange?.[1] ?? null;
    effectOk = c.lift !== null && c.lift > 1 && hi !== null && c.lift > hi;
    direction = effectOk ? "positiva" : null;
    add(
      "teste",
      t("Comparação com o acaso"),
      p === null ? "falhou" : effectOk && p < REVIEW.alpha ? "ok" : "falhou",
      p === null ? t("Sem permutação.") : t("Razão observado/esperado {lift}; faixa do acaso até {hi}; valor-p {p}.", { lift: c.lift ?? "-", hi: hi ?? "-", p: p }),
    );
    add("multiplas", t("Correção para comparações múltiplas"), "nao_se_aplica", t("Um único teste."));
    add("sazonalidade", t("Sazonalidade"), "ok", t("O esperado sorteia períodos da distribuição geral da segunda fonte: o padrão comum de cada período entra no acaso."));
    add("normalizacao", t("Normalização"), "nao_se_aplica", t("Cada unidade é comparada com ela mesma."));
    const k = c.coarser;
    if (k) {
      const kHi = k.chanceRange?.[1] ?? null;
      const holds = k.lift !== null && k.lift > 1 && kHi !== null && k.lift > kHi && k.pValue !== null && k.pValue < REVIEW.alpha;
      add(
        "escala",
        t("Escala espacial"),
        holds ? "ok" : "limitado",
        t("Em células maiores (H3 res. {res}): razão {lift}, faixa do acaso até {hi}, valor-p {p}.", { res: k.res, lift: k.lift ?? "-", hi: kHi ?? "-", p: k.pValue ?? "-" }),
      );
      if (!holds) capWeak = t("O efeito não se mantém em células maiores: depende da escala escolhida.");
    } else {
      add("escala", t("Escala espacial"), "nao_se_aplica", t("Sensibilidade de escala só para células H3."));
    }
  } else if (r.method === "lead_lag" && r.lag) {
    const l = r.lag;
    const minPeriods = l.lags.length - 1 + REVIEW.lag.extraPeriods;
    sampleOk = l.units >= REVIEW.lag.minUnits && l.periods >= minPeriods;
    sampleStrong = l.units >= REVIEW.lag.consistentUnits;
    add(
      "amostra",
      t("Amostra mínima"),
      sampleOk ? "ok" : "falhou",
      t("{u} unidades e {n} períodos (mínimo {minU} unidades e {minN} períodos).", { u: l.units, n: l.periods, minU: REVIEW.lag.minUnits, minN: minPeriods }),
    );
    p = l.bestPValue ?? null;
    effectOk = l.bestR !== null && l.bestR > 0;
    direction = effectOk ? "positiva" : null;
    add(
      "teste",
      t("Comparação com o acaso"),
      p === null ? "falhou" : effectOk && p < REVIEW.alpha ? "ok" : "falhou",
      p === null ? t("Sem permutação.") : t("Melhor defasagem {k} com correlação {r}; valor-p {p}.", { k: l.bestLag ?? "-", r: l.bestR ?? "-", p: p }),
    );
    add("multiplas", t("Correção para comparações múltiplas"), p === null ? "falhou" : "ok", t("O valor-p compara o melhor atraso com o máximo do acaso entre as {n} defasagens.", { n: l.lags.length }));
    add("sazonalidade", t("Sazonalidade"), "ok", t("Nível de cada unidade e padrão comum de cada período removidos antes da correlação."));
    add("normalizacao", t("Normalização"), "nao_se_aplica", t("Cada unidade é comparada com ela mesma ao longo do tempo."));
    if (l.units < 3) capWeak = t("Série única: tendência comum não se separa da defasagem.");
  } else if (r.method === "correlate" && r.corr) {
    const c = r.corr;
    sampleOk = c.n >= REVIEW.corr.minUnits;
    sampleStrong = c.n >= REVIEW.corr.consistentUnits;
    add("amostra", t("Amostra mínima"), sampleOk ? "ok" : "falhou", t("{n} unidades (mínimo {min}).", { n: c.n, min: REVIEW.corr.minUnits }));
    p = c.pValue;
    const [lo, hi] = c.interval ?? [null, null];
    effectOk = c.rho !== null && lo !== null && hi !== null && (lo > 0 || hi < 0);
    direction = effectOk ? ((c.rho as number) > 0 ? "positiva" : "negativa") : null;
    add(
      "teste",
      t("Comparação com o acaso"),
      p === null ? "falhou" : effectOk && p < REVIEW.alpha ? "ok" : "falhou",
      p === null ? t("Sem permutação.") : t("Spearman {rho}, intervalo {lo} a {hi}; valor-p {p}.", { rho: c.rho ?? "-", lo: lo ?? "-", hi: hi ?? "-", p: p }),
    );
    add("multiplas", t("Correção para comparações múltiplas"), "nao_se_aplica", t("Um único teste."));
    const needsNorm = r.spatialUnit === "h3_9" || r.spatialUnit === "ward";
    const normOk = !needsNorm || r.normalize !== "none";
    add(
      "normalizacao",
      t("Normalização"),
      normOk ? "ok" : "falhou",
      normOk ? t("Taxas por tamanho da unidade.") : t("Unidades de tamanhos diferentes sem normalização."),
    );
    if (!normOk) return descriptive(t("Comparação entre áreas sem normalização: o tamanho da unidade explicaria a relação."));
    if (needsNorm) {
      // Vizinhas se parecem (autocorrelação espacial): permutar unidades como independentes deixa o
      // valor-p otimista. Com blocos de vizinhas suficientes, a permutação respeita a vizinhança.
      const blocks = c.blocks ?? 0;
      if (blocks >= REVIEW.corr.minBlocks) {
        add("espacial", t("Dependência espacial"), "ok", t("Permutação e intervalo por {n} blocos de células vizinhas.", { n: blocks }));
      } else {
        add(
          "espacial",
          t("Dependência espacial"),
          "limitado",
          blocks
            ? t("Só {n} blocos de vizinhas (mínimo {min}): a permutação por blocos tem pouca base.", { n: blocks, min: REVIEW.corr.minBlocks })
            : t("A permutação trata unidades vizinhas como independentes; o valor-p tende a sair otimista."),
        );
        capWeak = t("Unidades vizinhas não são independentes: sem permutação por blocos, a associação fica como fraca.");
      }
    }
  }

  // Testes da sessão: o valor-p é ajustado pelos outros estudos completos já feitos (BH).
  const previous = r.sessionPValues ?? [];
  if (p !== null && previous.length) {
    const q = benjaminiHochberg([p, ...previous])[0];
    add(
      "sessao",
      t("Testes da sessão"),
      q < REVIEW.alpha ? "ok" : "limitado",
      t("{n} estudos completos nesta sessão; valor-p ajustado {q}.", { n: previous.length + 1, q: Math.round(q * 10000) / 10000 }),
    );
    if (p < REVIEW.alpha && q >= REVIEW.alpha) reasons.push(t("Depois da correção pelos {n} estudos da sessão, o resultado não se distingue do acaso.", { n: previous.length + 1 }));
    p = q;
  }

  if (!sampleOk) return descriptive(t("Amostra abaixo do mínimo para falar em associação."));
  if (p === null) return descriptive(t("Sem comparação com o acaso."));
  if (!effectOk || p >= REVIEW.alpha) return descriptive(t("O resultado não se distingue do acaso."));

  if (capWeak) return { level: "Associação fraca", direction, checks, reasons: [...reasons, capWeak] };
  if (p < REVIEW.strictAlpha && sampleStrong) {
    return { level: "Associação consistente", direction, checks, reasons: [...reasons, t("Acima do acaso com folga, em amostra ampla e com as correções aplicáveis.")] };
  }
  return {
    level: "Associação fraca",
    direction,
    checks,
    reasons: [...reasons, p >= REVIEW.strictAlpha ? t("Acima do acaso, mas sem folga (valor-p entre 0,01 e 0,05).") : t("Acima do acaso, mas a amostra não é ampla o bastante para chamar de consistente.")],
  };
}
