import "server-only";

import { tool } from "ai";
import { z } from "zod";

import {
  evaluateTriage,
  filterKey,
  invalidUses,
  pairKey,
  periodApplies,
  QUESTION_TYPES,
  type FilterCounts,
  type PairOverlap,
  type TriageResult,
} from "../analyst/triage.ts";
import type { Catalog, DatasetInfo } from "../catalog.ts";
import type { Lang } from "../i18n/index.ts";
import { runReadOnlyQuery } from "../db/connection.ts";
import { periodEnd, periodStart } from "../queries/builders.ts";
import { num, periodValue } from "./shared.ts";

export type TriageVerdictOutput = TriageResult;

/** Métrica de contagem do dataset (para medir o tamanho de amostra de um filtro). */
function countMetric(info: DatasetInfo): string | null {
  const entries = Object.entries(info.metrics);
  return (entries.find(([, expr]) => /^count\(\*\)$/i.test(expr.trim())) ?? entries[0])?.[0] ?? null;
}

async function filterCounts(
  catalog: Catalog,
  filters: { dataset: string; dimension: string; value: string }[],
  periodFor: (f: { dataset: string }) => { from?: string; to?: string } | undefined,
): Promise<FilterCounts> {
  const out: FilterCounts = {};
  await Promise.all(
    filters.map(async (f) => {
      const info = catalog.facts.find((d) => d.name === f.dataset);
      const metric = info && countMetric(info);
      if (!info || !metric || !(f.dimension in info.dimensions)) return;
      const period = periodFor(f);
      const params: (string | number)[] = [f.dataset, metric, f.dimension, f.value];
      let where = "dataset = ? AND metric = ? AND unit_type = 'city' AND dimension = ? AND dim_value = ?";
      if (period?.from) {
        where += " AND period >= CAST(? AS DATE)";
        params.push(periodStart(period.from));
      }
      if (period?.to) {
        where += " AND period <= CAST(? AS DATE)";
        params.push(periodEnd(period.to));
      }
      const { rows } = await runReadOnlyQuery(`SELECT sum(value) AS n FROM signals WHERE ${where}`, { params });
      out[filterKey(f)] = num(rows[0]?.n) ?? 0;
    }),
  );
  return out;
}

/** Células H3 com registro das duas fontes de cada par, no período (P1-06). */
async function pairOverlap(catalog: Catalog, datasets: string[], period: { from?: string; to?: string } | undefined): Promise<PairOverlap> {
  const located = [...new Set(datasets)].filter((n) => {
    const d = catalog.facts.find((x) => x.name === n);
    return d && d.strategy !== "none";
  });
  const out: PairOverlap = {};
  const cells = (alias: string, params: (string | number)[], dataset: string) => {
    params.push(dataset);
    let where = `${alias}.dataset = ? AND ${alias}.unit_type = 'h3_9' AND ${alias}.dimension = '_total' AND ${alias}.h3_9 IS NOT NULL AND ${alias}.value > 0`;
    if (period?.from) {
      where += ` AND ${alias}.period >= CAST(? AS DATE)`;
      params.push(periodStart(period.from));
    }
    if (period?.to) {
      where += ` AND ${alias}.period <= CAST(? AS DATE)`;
      params.push(periodEnd(period.to));
    }
    return `SELECT ${alias}.h3_9 FROM signals ${alias} WHERE ${where} GROUP BY 1`;
  };
  const pairs: [string, string][] = [];
  for (let i = 0; i < located.length; i++) for (let j = i + 1; j < located.length; j++) pairs.push([located[i], located[j]]);
  await Promise.all(
    pairs.map(async ([a, b]) => {
      const params: (string | number)[] = [];
      const sql = `SELECT count(*) AS n FROM (${cells("x", params, a)} INTERSECT ${cells("y", params, b)})`;
      try {
        const { rows } = await runReadOnlyQuery(sql, { params });
        out[pairKey(a, b)] = num(rows[0]?.n) ?? 0;
      } catch {
        out[pairKey(a, b)] = null; // sem a medida, a triagem segue sem esse critério
      }
    }),
  );
  return out;
}

export function makeTriageVerdict(catalog: Catalog, lang: Lang = "pt") {
  const names = catalog.facts.map((d) => d.name) as [string, ...string[]];
  const dataset = z.enum(names);
  return tool({
    description:
      "Triagem do Analista. Use ANTES de responder qualquer pergunta que peça relação entre fontes, " +
      "causa, explicação, previsão, padrão, comparação com o acaso, ou que julgue pessoas e empresas; " +
      "e sempre que tiver dúvida se os dados sustentam a pergunta. Você classifica a pergunta; regras " +
      "conferem o catálogo e decidem o veredito (direto, reformular, inviável ou estudo). Mostra um cartão.",
    inputSchema: z.object({
      question: z.string().describe("A pergunta do usuário, como ele escreveu."),
      question_type: z
        .enum(QUESTION_TYPES)
        .describe(
          "lookup: consulta de um número ou lista, inclusive a contagem de registros que aparecem em duas fontes (ex.: quantos endereços tiveram alvará e também corte de vala em 2025); " +
            "comparison: compara grupos ou períodos; association: pergunta se duas coisas andam juntas mais do que o acaso explicaria; causal: uma coisa causa ou explica outra; prediction: prever ou antecipar.",
        ),
      datasets: z.array(dataset).max(4).describe("Fontes do catálogo que a pergunta envolve."),
      uses: z
        .array(
          z.object({
            dataset,
            kind: z
              .enum(["metric", "dimension", "attribute", "column"])
              .describe("column: qualquer coluna documentada do dataset (describe_catalog com detail = colunas), para cálculos que não são métricas prontas."),
            name: z.string().describe("Nome da métrica, dimensão ou atributo como aparece no catálogo (ex.: builder, não builder_name), ou o nome exato da coluna."),
            role: z
              .enum(["calculo", "filtro", "agrupamento"])
              .describe("Por que o campo é indispensável: entra no cálculo, filtra os registros ou define os grupos."),
          }),
        )
        .describe(
          "Só os campos sem os quais a resposta não pode ser calculada (até 4). Teste cada um: se a resposta sai igual sem ele, ele não entra. " +
            "Nada de campos 'de contexto' (status, construtora, tipo) que a pergunta não pede. " +
            "Ex.: 'tempo médio entre pedido e emissão de alvarás' usa só application_date e issued_date (kind column, role calculo). " +
            "Não inclua os eixos comuns (ward, célula H3) quando só localizam: toda fonte localizada os tem.",
        )
        .max(4),
      filters: z
        .array(z.object({ dataset, dimension: z.string(), value: z.string().describe("Valor exato da dimensão.") }))
        .describe("Filtros por valor de dimensão (ex.: client_group = Enbridge Gas)."),
      missing_sources: z
        .array(z.string())
        .describe(
          "Fontes inteiras que a pergunta cita e a plataforma não tem (ex.: clima, tráfego, população, renda, acidentes, buracos). " +
            "NÃO liste o que faltaria para provar causa ou culpa, nem problemas de cobertura: isso as regras avaliam. Vazio se as fontes citadas existem.",
        ),
      missing_columns: z
        .array(z.string())
        .describe(
          "Colunas que a pergunta pede diretamente e não existem nas fontes do catálogo (ex.: área em m², custo real, data de conserto). " +
            "Mesma regra: nada sobre provar causa ou culpa, nada sobre cobertura. Resolução de tempo insuficiente vai em time_grain, não aqui. " +
            "Padrões, anomalias, taxas e comparações são calculados pelas ferramentas, não são colunas. Vazio se o que a pergunta pede existe.",
        ),
      period: z.object({ from: periodValue.optional(), to: periodValue.optional() }).optional(),
      period_datasets: z
        .array(dataset)
        .optional()
        .describe(
          "Fontes a que o período se aplica. Omitir quando vale para todas. Ex.: 'pontes em condição ruim em wards com recapeamento previsto para 2026': o período vale só para road_resurfacing; a condição das pontes é o estado atual.",
        ),
      time_grain: z
        .enum(["none", "day", "month", "year"])
        .describe("Resolução de tempo que a pergunta pede explicitamente (\"por mês\", \"cada dia\"). Se a pergunta não pede, none."),
      crossing: z
        .enum(["none", "spatial", "temporal", "spatiotemporal"])
        .describe("Como as fontes se relacionam na pergunta: no mesmo lugar, no mesmo período, ou os dois."),
      compares_areas: z.boolean().describe("A pergunta compara wards, células ou trechos entre si?"),
      measure: z
        .enum(["contagem", "taxa", "indefinido"])
        .optional()
        .describe(
          "Ao comparar áreas, o que a pergunta mede, ao pé da letra. contagem: quantidade (\"quantos\", \"mais possuem\", \"maior número\", \"têm mais\"). " +
            "taxa: só quando a pergunta pede densidade ou proporção (\"por km²\", \"por km de via\", \"proporcionalmente\", \"densidade\", \"relativo ao tamanho\"). indefinido: não compara áreas.",
        ),
      mechanism: z
        .string()
        .nullable()
        .describe(
          "Motivo físico, operacional ou econômico concreto para a relação ou o padrão. Ex.: escavar a vala reabre o pavimento recém-recapeado; " +
            "obras novas pedem ligações de gás, água e luz; o inverno concentra reparos de rede. null se não houver um motivo concreto.",
        ),
      assigns_blame: z.boolean().describe("A pergunta atribui intenção, culpa ou juízo moral a pessoas ou empresas?"),
      alternatives: z
        .array(z.string().max(200))
        .min(2)
        .max(3)
        .describe("2 a 3 perguntas próximas que os dados do catálogo sustentam, com métricas objetivas."),
    }),
    execute: async (input): Promise<TriageVerdictOutput> => {
      const invalid = invalidUses(catalog, input);
      if (invalid) throw new Error(invalid);
      const counts = await filterCounts(
        catalog,
        input.filters,
        (f) => (periodApplies(input, f.dataset) ? input.period : undefined),
      );
      const spatial = input.crossing === "spatial" || input.crossing === "spatiotemporal";
      const overlap = spatial && input.datasets.length >= 2 ? await pairOverlap(catalog, input.datasets, input.period_datasets?.length ? undefined : input.period) : {};
      return evaluateTriage(catalog, { ...input, mechanism: input.mechanism ?? null }, counts, lang, overlap);
    },
    toModelOutput: ({ output }) => ({
      type: "json",
      value: {
        verdict: output.verdict,
        question_type: output.questionType,
        problems: output.checks.filter((c) => c.status !== "ok").map((c) => `${c.label}: ${c.detail}`),
        requirements: output.requirements,
        confidence_ceiling: output.confidenceCeiling,
        next: output.next,
      },
    }),
  });
}
