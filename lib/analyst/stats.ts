/**
 * Estatística dos métodos analíticos (PRD seção 8.8), em funções puras sobre dados já agregados
 * por unidade e período. O SQL só agrega; o teste contra o acaso acontece aqui, com semente fixa,
 * para ser reprodutível e testável com efeitos sintéticos conhecidos.
 */

/** Gerador pseudoaleatório com semente (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], random: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Quantil com interpolação linear (q entre 0 e 1). */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) return NaN;
  const s = values.slice().sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function pearson(x: number[], y: number[]): number {
  const n = x.length;
  if (n < 3) return NaN;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx === 0 || syy === 0 ? NaN : sxy / Math.sqrt(sxx * syy);
}

/** Postos com média nos empates. */
export function ranks(values: number[]): number[] {
  const idx = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(values.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k][1]] = r;
    i = j + 1;
  }
  return out;
}

export function spearman(x: number[], y: number[]): number {
  return pearson(ranks(x), ranks(y));
}

const round = (v: number, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// --------------------------------------------------------------------------- coocorrência

export type UnitPeriodCount = { unit: string; period: number; n: number };

export type CoOccurrenceStats = {
  /** Pares (A, B) na mesma unidade com B de 0 a `window` períodos depois de A. */
  observed: number;
  /** Esperado se os períodos de B fossem sorteados da distribuição geral de B (mesmas unidades). */
  expected: number;
  lift: number | null;
  /** Faixa de 95% do lift sob o acaso (permutação temporal de B). */
  chanceRange: [number | null, number | null];
  pValue: number | null;
  unitsWithA: number;
  unitsWithBoth: number;
  eventsA: number;
  eventsBInUnitsWithA: number;
  permutations: number;
  /** Pares observados e esperados por período de A, para o gráfico. */
  byPeriod: { period: number; observed: number; expected: number }[];
};

/**
 * Coocorrência com permutação temporal: cada evento de B mantém sua unidade e recebe um período
 * sorteado da distribuição geral de B. Assim o esperado já incorpora quantos B cada unidade tem
 * (lugares movimentados têm mais de tudo) e a forma da série no tempo.
 */
export function coOccurrence(
  a: UnitPeriodCount[],
  b: UnitPeriodCount[],
  bAll: { period: number; n: number }[],
  opts: { window: number; permutations: number; seed: number },
): CoOccurrenceStats {
  const W = Math.max(0, Math.round(opts.window));
  const domain = bAll.filter((r) => r.n > 0).sort((x, y) => x.period - y.period);
  const totalB = domain.reduce((s, r) => s + r.n, 0);
  const periods = domain.map((r) => r.period);
  const cdf: number[] = [];
  let acc = 0;
  for (const r of domain) {
    acc += r.n / (totalB || 1);
    cdf.push(acc);
  }

  const aByUnit = new Map<string, UnitPeriodCount[]>();
  for (const r of a) if (r.n > 0) aByUnit.set(r.unit, [...(aByUnit.get(r.unit) ?? []), r]);
  const bByUnit = new Map<string, UnitPeriodCount[]>();
  for (const r of b) if (r.n > 0 && aByUnit.has(r.unit)) bByUnit.set(r.unit, [...(bByUnit.get(r.unit) ?? []), r]);

  // c_u(t): quantos A da unidade u "cobrem" o período t (A em t-W .. t)
  const cover = (rows: UnitPeriodCount[], t: number) => rows.reduce((s, r) => (t >= r.period && t - r.period <= W ? s + r.n : s), 0);

  let observed = 0;
  let expected = 0;
  let unitsWithBoth = 0;
  let eventsB = 0;
  const units: { nB: number; c: number[] }[] = [];
  const obsByPeriod = new Map<number, number>();
  const expByPeriod = new Map<number, number>();
  for (const [unit, aRows] of aByUnit) {
    const bRows = bByUnit.get(unit) ?? [];
    const nB = bRows.reduce((s, r) => s + r.n, 0);
    if (nB === 0) continue;
    unitsWithBoth++;
    eventsB += nB;
    const c = periods.map((t) => cover(aRows, t));
    units.push({ nB, c });
    for (const ar of aRows) {
      let pairs = 0;
      let exp = 0;
      for (const br of bRows) if (br.period >= ar.period && br.period - ar.period <= W) pairs += ar.n * br.n;
      domain.forEach((d, i) => {
        if (periods[i] >= ar.period && periods[i] - ar.period <= W) exp += ar.n * nB * (d.n / totalB);
      });
      observed += pairs;
      expected += exp;
      obsByPeriod.set(ar.period, (obsByPeriod.get(ar.period) ?? 0) + pairs);
      expByPeriod.set(ar.period, (expByPeriod.get(ar.period) ?? 0) + exp);
    }
  }

  const random = rng(opts.seed);
  const draw = () => {
    const u = random();
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const nulls: number[] = [];
  for (let p = 0; p < opts.permutations && totalB > 0; p++) {
    let s = 0;
    for (const u of units) for (let k = 0; k < u.nB; k++) s += u.c[draw()];
    nulls.push(s);
  }
  const ge = nulls.filter((v) => v >= observed).length;
  return {
    observed,
    expected: round(expected, 2) ?? 0,
    lift: expected > 0 ? round(observed / expected) : null,
    chanceRange: expected > 0 && nulls.length ? [round(quantile(nulls, 0.025) / expected), round(quantile(nulls, 0.975) / expected)] : [null, null],
    pValue: nulls.length ? round((ge + 1) / (nulls.length + 1), 4) : null,
    unitsWithA: aByUnit.size,
    unitsWithBoth,
    eventsA: a.reduce((s, r) => s + r.n, 0),
    eventsBInUnitsWithA: eventsB,
    permutations: nulls.length,
    byPeriod: [...expByPeriod.keys()]
      .sort((x, y) => x - y)
      .map((p) => ({ period: p, observed: obsByPeriod.get(p) ?? 0, expected: round(expByPeriod.get(p) ?? 0, 2) ?? 0 })),
  };
}

// --------------------------------------------------------------------------- defasagem

export type LeadLagStats = {
  lags: { lag: number; r: number | null; lo: number | null; hi: number | null }[];
  bestLag: number | null;
  bestR: number | null;
  /**
   * Valor-p do melhor atraso contra o máximo do acaso entre todas as defasagens testadas: escolher o
   * maior de vários picos favorece o acaso, e a faixa de cada defasagem sozinha não leva isso em conta.
   */
  bestPValue: number | null;
  /** Percentil 95 do maior valor do acaso entre as defasagens (limiar para o melhor atraso). */
  maxHi: number | null;
  units: number;
  periods: number;
  permutations: number;
};

/** Matriz unidade × período, com zeros onde não houve registro. */
export function toMatrix(rows: UnitPeriodCount[], units: string[], periods: number[]): number[][] {
  const ui = new Map(units.map((u, i) => [u, i]));
  const pi = new Map(periods.map((p, i) => [p, i]));
  const m = units.map(() => new Array<number>(periods.length).fill(0));
  for (const r of rows) {
    const i = ui.get(r.unit);
    const j = pi.get(r.period);
    if (i !== undefined && j !== undefined) m[i][j] += r.n;
  }
  return m;
}

/**
 * Remove a média de cada unidade e de cada período (tamanho da unidade e sazonalidade comum).
 * Com menos de 3 unidades o padrão comum não é separável da própria série: só a média da unidade sai.
 */
function demean(m: number[][]): number[][] {
  if (m.length < 3) return m.map((r) => {
    const mean = r.reduce((s, v) => s + v, 0) / (r.length || 1);
    return r.map((v) => v - mean);
  });
  const U = m.length;
  const T = m[0]?.length ?? 0;
  const row = m.map((r) => r.reduce((s, v) => s + v, 0) / T);
  const col = Array.from({ length: T }, (_, j) => m.reduce((s, r) => s + r[j], 0) / U);
  const grand = row.reduce((s, v) => s + v, 0) / U;
  return m.map((r, i) => r.map((v, j) => v - row[i] - col[j] + grand));
}

function lagCorr(a: number[][], b: number[][], lag: number, order?: number[]): number {
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    const br = order ? b[order[i]] : b[i];
    for (let t = 0; t + lag < a[i].length; t++) {
      sab += a[i][t] * br[t + lag];
      saa += a[i][t] * a[i][t];
      sbb += br[t + lag] * br[t + lag];
    }
  }
  return saa === 0 || sbb === 0 ? NaN : sab / Math.sqrt(saa * sbb);
}

/**
 * Correlação cruzada A(t) × B(t + k), somada sobre as unidades, depois de remover o efeito de
 * cada unidade e de cada período. O acaso é estimado trocando as séries de B entre unidades.
 */
export function leadLag(a: number[][], b: number[][], opts: { maxLag: number; permutations: number; seed: number }): LeadLagStats {
  const A = demean(a);
  const B = demean(b);
  const T = a[0]?.length ?? 0;
  const maxLag = Math.max(0, Math.min(opts.maxLag, T - 3));
  const random = rng(opts.seed);
  // Acaso: com 3 ou mais unidades, troca as séries de B entre unidades; com menos, desloca cada
  // série de B circularmente por um atraso sorteado maior que a defasagem máxima.
  const idx = a.map((_, i) => i);
  const many = a.length > 2;
  const orders = many ? Array.from({ length: opts.permutations }, () => shuffle(idx, random)) : [];
  const shifted =
    !many && T > 2 * (maxLag + 1)
      ? Array.from({ length: opts.permutations }, () =>
          B.map((row) => {
            const s = maxLag + 1 + Math.floor(random() * (T - 2 * (maxLag + 1) + 1));
            return row.map((_, t) => row[(t + s) % T]);
          }),
        )
      : [];
  const lags = [];
  const nPerm = many ? orders.length : shifted.length;
  // Maior correlação do acaso entre todas as defasagens, por permutação (correção pelo máximo)
  const maxNull = new Array<number>(nPerm).fill(-Infinity);
  let bestRaw = -Infinity;
  for (let k = 0; k <= maxLag; k++) {
    const r = lagCorr(A, B, k);
    if (Number.isFinite(r) && r > bestRaw) bestRaw = r;
    const perm = many ? orders.map((o) => lagCorr(A, B, k, o)) : shifted.map((bs) => lagCorr(A, bs, k));
    perm.forEach((v, i) => {
      if (Number.isFinite(v) && v > maxNull[i]) maxNull[i] = v;
    });
    const nulls = perm.filter(Number.isFinite);
    lags.push({ lag: k, r: round(r), lo: nulls.length ? round(quantile(nulls, 0.025)) : null, hi: nulls.length ? round(quantile(nulls, 0.975)) : null });
  }
  const valid = lags.filter((l) => l.r !== null);
  const best = valid.length ? valid.reduce((m, l) => ((l.r as number) > (m.r as number) ? l : m)) : null;
  const maxes = maxNull.filter(Number.isFinite);
  const bestPValue = best && maxes.length ? round((1 + maxes.filter((v) => v >= bestRaw).length) / (1 + maxes.length), 4) : null;
  const maxHi = maxes.length ? round(quantile(maxes, 0.95)) : null;
  return { lags, bestLag: best?.lag ?? null, bestR: best?.r ?? null, bestPValue, maxHi, units: a.length, periods: T, permutations: nPerm };
}

// --------------------------------------------------------------------------- correlação

export type CorrelateStats = {
  rho: number | null;
  interval: [number | null, number | null];
  pValue: number | null;
  n: number;
  permutations: number;
  /** número de blocos espaciais da permutação; null quando as unidades são tratadas como independentes */
  blocks: number | null;
};

/**
 * Célula-pai de uma célula H3 (texto decimal, como sai de CAST(h3_9 AS VARCHAR), ou hexadecimal),
 * em hexadecimal; null se não for uma célula ou se `res` for mais fina que a da célula. Só
 * operações de bits sobre o índice (resolução nos bits 52-55, um dígito de 3 bits por resolução,
 * 7 nos dígitos abaixo da resolução), sem biblioteca H3.
 */
export function h3Parent(cell: string, res: number): string | null {
  let h: bigint;
  try {
    h = /^[0-9a-f]{15,16}$/i.test(cell) && /[a-f]/i.test(cell) ? BigInt(`0x${cell}`) : BigInt(cell);
  } catch {
    return null;
  }
  // BigInt(n) em vez de literais 1n: o tsconfig mira ES2017.
  const [b1, b7, b15, s52, s59] = [BigInt(1), BigInt(7), BigInt(15), BigInt(52), BigInt(59)];
  if (((h >> s59) & b15) !== b1) return null;
  const own = Number((h >> s52) & b15);
  if (res < 0 || res > own) return null;
  h = (h & ~(b15 << s52)) | (BigInt(res) << s52);
  for (let d = res + 1; d <= 15; d++) h |= b7 << BigInt((15 - d) * 3);
  return h.toString(16);
}

/** Índices agrupados por bloco, na ordem de entrada. */
function groupBy(blocks: readonly string[]): number[][] {
  const m = new Map<string, number[]>();
  blocks.forEach((b, i) => {
    const g = m.get(b);
    if (g) g.push(i);
    else m.set(b, [i]);
  });
  return [...m.values()];
}

/**
 * Spearman com intervalo por reamostragem (bootstrap) e valor-p por permutação.
 *
 * Com `blocks` (um rótulo por unidade, por exemplo a célula-pai H3 res. 7), unidades vizinhas
 * deixam de ser tratadas como independentes: a permutação troca os valores de y só dentro de cada
 * bloco (o que se compara é a relação entre vizinhas, não o gradiente da cidade) e o intervalo
 * reamostra blocos inteiros. Sem blocos, o valor-p sai otimista quando há autocorrelação espacial.
 */
export function correlate(
  x: number[],
  y: number[],
  opts: { permutations: number; bootstrap: number; seed: number; blocks?: readonly string[] },
): CorrelateStats {
  const n = x.length;
  const rho = spearman(x, y);
  const groups = opts.blocks && opts.blocks.length === n ? groupBy(opts.blocks) : null;
  if (!Number.isFinite(rho)) return { rho: null, interval: [null, null], pValue: null, n, permutations: 0, blocks: groups?.length ?? null };
  const random = rng(opts.seed);
  const boots: number[] = [];
  for (let b = 0; b < opts.bootstrap; b++) {
    const xs: number[] = [];
    const ys: number[] = [];
    if (groups) {
      for (let k = 0; k < groups.length; k++) {
        for (const j of groups[Math.floor(random() * groups.length)]) {
          xs.push(x[j]);
          ys.push(y[j]);
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        const j = Math.floor(random() * n);
        xs.push(x[j]);
        ys.push(y[j]);
      }
    }
    const r = spearman(xs, ys);
    if (Number.isFinite(r)) boots.push(r);
  }
  const rx = ranks(x);
  const ry = ranks(y);
  let ge = 0;
  for (let p = 0; p < opts.permutations; p++) {
    let perm: number[];
    if (groups) {
      perm = ry.slice();
      for (const g of groups) {
        if (g.length < 2) continue;
        const values = shuffle(g.map((i) => ry[i]), random);
        g.forEach((i, k) => (perm[i] = values[k]));
      }
    } else {
      perm = shuffle(ry, random);
    }
    if (Math.abs(pearson(rx, perm)) >= Math.abs(rho)) ge++;
  }
  return {
    rho: round(rho),
    interval: boots.length ? [round(quantile(boots, 0.025)), round(quantile(boots, 0.975))] : [null, null],
    pValue: opts.permutations ? round((ge + 1) / (opts.permutations + 1), 4) : null,
    n,
    permutations: opts.permutations,
    blocks: groups?.length ?? null,
  };
}

// --------------------------------------------------------------------------- anomalias

export type Anomaly = {
  unit: string;
  period: number;
  value: number;
  baseline: number;
  lastYear: number | null;
  score: number;
  /** Valor-p ajustado por Benjamini-Hochberg entre todas as combinações testadas. */
  qValue: number;
};

/** Complemento da função erro (Numerical Recipes, erro relativo abaixo de 1,2e-7). */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/** Valor-p bilateral de um escore z. */
export function twoSidedP(z: number): number {
  return Math.min(1, erfc(Math.abs(z) / Math.SQRT2));
}

/**
 * Valores-p ajustados por Benjamini-Hochberg (controle da taxa de falsas descobertas), na ordem
 * de entrada. `m` permite contar testes cujo valor-p não foi guardado (todos tratados como 1).
 */
export function benjaminiHochberg(p: number[], m = p.length): number[] {
  const order = p.map((_, i) => i).sort((i, j) => p[i] - p[j]);
  const q = new Array<number>(p.length);
  let min = 1;
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k];
    min = Math.min(min, (p[i] * m) / (k + 1));
    q[i] = min;
  }
  return q;
}

/**
 * Desvio contra a média dos 12 períodos anteriores, com desvio-padrão mínimo de raiz(média)
 * (contagens têm ruído de Poisson), e o mesmo período do ano anterior como referência.
 * Só avalia períodos a partir de `from` com 12 períodos de histórico.
 *
 * Com milhares de combinações unidade × período, um limiar fixo de desvios deixa passar dezenas
 * por acaso. Por isso o alerta exige as duas coisas: escore acima de `threshold` e valor-p ajustado
 * por Benjamini-Hochberg (sobre todas as combinações testadas) até `fdr`.
 */
export function anomalies(
  series: Map<string, Map<number, number>>,
  opts: { from: number; to: number; threshold: number; limit: number; minBaseline?: number; fdr?: number },
): { items: Anomaly[]; tested: number; flagged: number; aboveThreshold: number; fdr: number } {
  const fdr = opts.fdr ?? 0.05;
  const candidates: Omit<Anomaly, "qValue">[] = [];
  const pCandidates: number[] = [];
  let tested = 0;
  for (const [unit, values] of series) {
    for (let t = opts.from; t <= opts.to; t++) {
      const hist = Array.from({ length: 12 }, (_, k) => values.get(t - 12 + k) ?? 0);
      const mean = hist.reduce((s, v) => s + v, 0) / 12;
      const v = values.get(t) ?? 0;
      if (mean === 0 && v === 0) continue;
      tested++;
      const sd = Math.sqrt(hist.reduce((s, h) => s + (h - mean) ** 2, 0) / 11);
      const score = (v - mean) / Math.max(sd, Math.sqrt(Math.max(mean, 1)));
      const low = score < 0 && mean < (opts.minBaseline ?? 5);
      if (Math.abs(score) >= opts.threshold && !low) {
        candidates.push({ unit, period: t, value: v, baseline: round(mean, 2) ?? 0, lastYear: values.has(t - 12) ? (values.get(t - 12) as number) : null, score: round(score, 2) ?? 0 });
        pCandidates.push(twoSidedP(score));
      }
    }
  }
  // Só os candidatos guardam valor-p; os demais testes entram em `m` como se tivessem valor-p 1.
  // Se algum deles tiver valor-p menor (queda forte com média baixa, que não conta como alerta),
  // o posto real do candidato seria maior e o ajuste menor: a aproximação só é mais conservadora.
  const q = benjaminiHochberg(pCandidates, tested);
  const items: Anomaly[] = candidates.map((c, i) => ({ ...c, qValue: round(q[i], 6) ?? 1 })).filter((c) => c.qValue <= fdr);
  items.sort((x, y) => Math.abs(y.score) - Math.abs(x.score));
  return { items: items.slice(0, opts.limit), tested, flagged: items.length, aboveThreshold: candidates.length, fdr };
}
