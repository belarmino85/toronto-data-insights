import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateText,
  isStepCount,
  streamText,
  toUIMessageStream,
} from "ai";

import { MAX_STEPS, routeNextStep } from "@/lib/analyst/routing";
import { getCatalog, getCatalogFor, localizeCatalog } from "@/lib/catalog";
import { paidAllowed, overDailyQuota } from "@/lib/chat/budget";
import { modelHistory, researchStage, sanitizeInput, signContext, TurnRecorder } from "@/lib/chat/context";
import {
  EXAMPLE_QUESTIONS,
  GREETING_REPLY,
  OUT_OF_SCOPE_REPLY,
  parseScopeAnswer,
  SCOPE_CLASSIFIER_PROMPT,
  scopeByRules,
} from "@/lib/chat/scope";
import { NarrationFilter } from "@/lib/chat/narration";
import { answeredAndSuggested } from "@/lib/chat/stop";
import { specFromTool, suggestNext } from "@/lib/chat/suggest";
import { clientIp, jsonError, rateLimited, sameOrigin } from "@/lib/http/guard";
import { getModel } from "@/lib/llm";
import { systemPrompt } from "@/lib/prompt";
import { fontesInstruction, parseFontes, scopeCatalog } from "@/lib/chat/fontes";
import { parseRecorte, recorteInstruction } from "@/lib/chat/recorte";
import { parsePerfil, perfilInstruction, prepararSelecoes, selecoesInstruction } from "@/lib/chat/selecoes";
import { buildTools, TOOL_NAMES } from "@/lib/tools";
import { withRecorte } from "@/lib/tools/recorte";
import { withDataVersion } from "@/lib/tools/data_version";
import { GroundingRecorder, type GroundingReport } from "@/lib/chat/grounding";
import { resolveDbSource } from "@/lib/db/source";
import { logEvent, turnId } from "@/lib/events";
import { LANG_FOR_MODEL, langFromHeaders, tr, translator, type Lang } from "@/lib/i18n";

export const maxDuration = 60;

type ToolName = (typeof TOOL_NAMES)[number];

/** As sugestões saem do código ao fim do turno (lib/chat/suggest.ts): o modelo não as escreve. */
const MODEL_TOOLS = TOOL_NAMES.filter((t) => t !== "suggest_next_steps");
const ANSWER_TOOLS = MODEL_TOOLS.filter((t) => t !== "analysis_plan" && t !== "triage_verdict");

// O cliente manda só as perguntas e os resumos assinados (lib/chat/history.ts); 200 KB sobra.
const MAX_BODY_BYTES = 200_000;
const REQUESTS_PER_WINDOW = 30;
/** Tokens de saída por chamada ao modelo: resposta curta mais o raciocínio do modelo. */
const MAX_OUTPUT_TOKENS = 4_000;

/** Segredo do HMAC dos resumos de turno. Sem ele, cada pergunta começa sem contexto. */
function contextSecret(): string | null {
  return process.env.CONTEXT_SECRET?.trim() || null;
}

export async function POST(req: Request) {
  const startedAt = Date.now();
  const lang = langFromHeaders(req.headers);
  const t = translator(lang);
  if (!sameOrigin(req)) return jsonError(403, t("Origem não permitida."));
  const ip = clientIp(req);
  if (rateLimited(`chat:${ip}`, REQUESTS_PER_WINDOW)) {
    return jsonError(429, t("Muitas perguntas em pouco tempo. Tente de novo em alguns minutos."));
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, t("Conversa longa demais: comece uma nova."));

  let body: { messages?: unknown; model?: string; recorte?: unknown; fontes?: unknown; selecoes?: unknown; perfil?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, t("Requisição inválida."));
  }
  const secret = contextSecret();
  const input = sanitizeInput(body.messages, secret);
  if (!input.ok) return jsonError(input.status, input.vars ? t("Pergunta longa demais: até {n} caracteres.", input.vars) : t(input.error));
  if (overDailyQuota(ip)) return jsonError(429, t("Limite diário de perguntas atingido. Volte amanhã."));

  const allowPaid = await paidAllowed();

  // Fase B: fora do tema ou cumprimento não chegam ao modelo principal.
  let scope = scopeByRules(input.question, input.history.length > 0);
  if (scope === "duvida") scope = await classifyScope(input.question, body.model, allowPaid);
  if (scope === "saudacao") return fixedReply(GREETING_REPLY, lang);
  if (scope === "fora") {
    console.info(JSON.stringify({ evt: "chat_out_of_scope", chars: input.question.length }));
    return fixedReply(OUT_OF_SCOPE_REPLY, lang);
  }

  const [fullCatalog, basePrompt] = await Promise.all([getCatalog(), systemPrompt(researchStage(input.history))]);
  // Fontes do estudo (até 5): o modelo e as ferramentas veem só elas e os eixos de referência
  // (lib/chat/fontes.ts). Sem seleção, as fontes curadas. Fontes da camada Study escolhidas são
  // carregadas aqui, antes de o modelo ver o catálogo (lib/db/study.ts).
  const fontes = parseFontes(body.fontes, fullCatalog.facts.map((d) => d.name));
  let selecoes: Awaited<ReturnType<typeof prepararSelecoes>> = { prontas: [], recusadas: [] };
  try {
    if (fontes) await getCatalogFor(fontes);
    // Seleções salvas citadas na pergunta: filtros revalidados como na aba Dados (lib/chat/selecoes.ts).
    selecoes = await prepararSelecoes(body.selecoes, lang);
  } catch (error) {
    console.error("study_sources", error);
    return jsonError(503, t("Não foi possível carregar as fontes do estudo agora: {erro}", { erro: error instanceof Error ? error.message : "erro" }));
  }
  // Textos do catálogo no idioma da página: títulos e ressalvas aparecem nos cartões das ferramentas.
  const localized = localizeCatalog(fullCatalog, lang);
  const catalog = scopeCatalog(localized, fontes);
  const titleOf = (n: string) => localized.datasets.find((d) => d.name === n)?.title ?? n;
  // Recorte do estudo (região e período do topo da tela): validado contra o catálogo e aplicado
  // pelas ferramentas onde a entrada não trouxe ward ou período (lib/chat/recorte.ts).
  const recorte = parseRecorte(body.recorte, catalog.wards.map((w) => w.ward));
  const wardName = (w: string) => catalog.wards.find((x) => x.ward === w)?.name ?? null;
  const instructions =
    basePrompt +
    fontesInstruction(fontes, titleOf) +
    recorteInstruction(recorte, wardName) +
    selecoesInstruction(selecoes.prontas, selecoes.recusadas) +
    perfilInstruction(parsePerfil(body.perfil)) +
    languageInstruction(lang);
  // Versão dos dados carimbada nas saídas que vão para o caderno (P0-03).
  const { version: dataVersion } = await resolveDbSource();
  const tools = withDataVersion(withRecorte(buildTools(catalog, lang, selecoes.prontas, dataVersion), recorte, catalog), dataVersion);
  const { model } = getModel(body.model, { allowPaid });
  // Redação final (passo só de texto) no perfil rápido; sem lista própria, é o mesmo modelo.
  const writer = getModel(body.model, { allowPaid, role: "rapido" }).model;
  const recorder = new TurnRecorder(input.question);
  const turn = turnId();
  // Números do texto final conferidos contra as saídas das ferramentas (lib/chat/grounding.ts).
  const grounding = new GroundingRecorder();
  let groundingReport: GroundingReport | null = null;
  const usage = { steps: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 };
  /** modelos que de fato responderam nos passos do turno (mais de um = houve reserva ou perfil rápido) */
  const models: string[] = [];

  const result = streamText({
    model,
    instructions,
    // Só os resumos assinados dos turnos anteriores voltam ao modelo (lib/chat/context.ts).
    messages: modelHistory(input.history, input.question),
    tools,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // As sugestões fecham a resposta, desde que o resultado já tenha sido comentado.
    stopWhen: [isStepCount(MAX_STEPS), answeredAndSuggested],
    prepareStep: ({ steps }) => {
      const route = routeNextStep(steps);
      switch (route.kind) {
        case "force":
          return { activeTools: [route.toolName as ToolName], toolChoice: { type: "tool", toolName: route.toolName as ToolName } };
        case "triage_first":
          return { activeTools: route.tools as ToolName[], toolChoice: "required" };
        case "text_only":
          return { activeTools: [], toolChoice: "none", model: writer };
        case "no_plan":
          return { activeTools: ANSWER_TOOLS };
        case "no_more_queries":
          return { activeTools: ANSWER_TOOLS.filter((t) => t !== "run_query" && t !== "query_data") };
        default:
          return { activeTools: MODEL_TOOLS };
      }
    },
    abortSignal: req.signal,
  });

  // Observa o turno para montar o resumo assinado e o registro de custo, e acrescenta as
  // sugestões (geradas em código) antes do fim da mensagem.
  const narration = new NarrationFilter<{ type: string }>();
  const observed = result.stream.pipeThrough(
    new TransformStream({
      transform(part, controller) {
        if (part.type === "finish") {
          groundingReport = grounding.report(input.question, lang);
          const summary = recorder.summary();
          const suggestions =
            summary.verdict === "direto" && summary.a
              ? suggestNext(
                  {
                    spec: recorder.lastQuery && specFromTool(recorder.lastQuery.tool, recorder.lastQuery.input, catalog.datasets),
                    datasets: summary.brief?.datasets,
                    rawWardCount: recorder.rawWardCount,
                  },
                  catalog,
                  lang,
                )
              : [];
          if (suggestions.length) {
            const toolCallId = `sugestoes-${Date.now()}`;
            const input = { suggestions };
            controller.enqueue({ type: "tool-call", toolCallId, toolName: "suggest_next_steps", input } as never);
            controller.enqueue({ type: "tool-result", toolCallId, toolName: "suggest_next_steps", input, output: input } as never);
          }
        }
        recorder.observe(part as Parameters<TurnRecorder["observe"]>[0]);
        grounding.observe(part as Parameters<GroundingRecorder["observe"]>[0]);
        if (part.type === "finish-step") {
          usage.steps++;
          if (part.response?.modelId && !models.includes(part.response.modelId)) models.push(part.response.modelId);
          usage.inputTokens += part.usage.inputTokens ?? 0;
          usage.outputTokens += part.usage.outputTokens ?? 0;
          usage.cachedInputTokens += part.usage.inputTokenDetails?.cacheReadTokens ?? 0;
          const cost = (part.providerMetadata?.openrouter as { usage?: { cost?: number } } | undefined)?.usage?.cost;
          if (typeof cost === "number") usage.costUsd += cost;
        }
        for (const p of narration.push(part)) controller.enqueue(p as typeof part);
      },
    }),
  );

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: observed,
      messageMetadata: ({ part }) => {
        if (part.type !== "finish") return undefined;
        logEvent({
          evt: "chat_turn",
          turn,
          lang,
          latencyMs: Date.now() - startedAt,
          models,
          stage: researchStage(input.history),
          verdict: recorder.verdictCode,
          tools: recorder.tools,
          queries: recorder.queries,
          paid: allowPaid,
          ...usage,
          numbersChecked: groundingReport?.checked ?? 0,
          numbersUnmatched: groundingReport?.unmatched.length ?? 0,
          causalTerms: groundingReport?.causal.length ?? 0,
        });
        if (groundingReport?.unmatched.length || groundingReport?.causal.length) {
          console.warn(JSON.stringify({ evt: "grounding_violation", unmatched: groundingReport.unmatched.length, causal: groundingReport.causal }));
        }
        const unmatched =
          groundingReport?.unmatched.length || groundingReport?.causal.length
            ? { grounding: { unmatched: groundingReport.unmatched.slice(0, 5), causal: groundingReport.causal.slice(0, 5) } }
            : {};
        return secret ? { turn, ctx: signContext(recorder.summary(), secret), ...unmatched } : { turn, ...unmatched };
      },
      onError: (error) => friendlyError(error, lang),
    }),
  });
}

/** Classificação de escopo nos casos que as regras não resolvem: uma chamada curta, sem ferramentas. */
async function classifyScope(question: string, preferred: string | undefined, allowPaid: boolean): Promise<"dentro" | "fora"> {
  try {
    const { model } = getModel(preferred, { allowPaid, role: "rapido" });
    const { text } = await generateText({
      model,
      instructions: SCOPE_CLASSIFIER_PROMPT,
      prompt: `Mensagem: """${question}"""\nResposta (DENTRO ou FORA):`,
      maxOutputTokens: 400,
      abortSignal: AbortSignal.timeout(8_000),
    });
    return parseScopeAnswer(text);
  } catch {
    // Sem classificador, a pergunta segue: a triagem ainda recusa o que não tem dados.
    return "dentro";
  }
}

/** Resposta fixa, sem modelo: texto e sugestões clicáveis no formato do componente de sugestões. */
function fixedReply(key: string, lang: Lang) {
  const text = tr(lang, key);
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: ({ writer }) => {
        writer.write({ type: "start" });
        writer.write({ type: "text-start", id: "t" });
        writer.write({ type: "text-delta", id: "t", delta: text });
        writer.write({ type: "text-end", id: "t" });
        const toolCallId = "fixed-suggestions";
        const input = { suggestions: EXAMPLE_QUESTIONS.map((q) => ({ label: tr(lang, q.label), prompt: tr(lang, q.prompt) })) };
        writer.write({ type: "tool-input-available", toolCallId, toolName: "suggest_next_steps", input });
        writer.write({ type: "tool-output-available", toolCallId, output: input });
        writer.write({ type: "finish" });
      },
    }),
  });
}

function friendlyError(error: unknown, lang: Lang): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (/429|rate limit|quota|limit exceeded/i.test(msg)) {
    return tr(lang, "O assistente atingiu o limite de uso por agora. Tente de novo mais tarde.");
  }
  console.error(error);
  return tr(lang, "Não foi possível responder agora. Tente de novo.");
}

/**
 * Idioma da resposta. O prompt do sistema está em português; em inglês e francês o modelo
 * escreve no idioma da página, com os mesmos limites (sem linguagem causal, os três níveis).
 */
function languageInstruction(lang: Lang): string {
  if (lang === "pt") return "";
  const levels = lang === "en" ? "Descriptive, Weak association, Consistent association" : "Descriptif, Association faible, Association constante";
  return (
    `\n\nIDIOMA DA RESPOSTA: o usuário está na versão do site em ${LANG_FOR_MODEL[lang]}. Escreva todo o texto da resposta ` +
    `nesse idioma, mesmo que a pergunta venha em outro. As regras continuam as mesmas: nada de linguagem causal, e os ` +
    `níveis de evidência, nesse idioma, são: ${levels}. Nomes de colunas, de datasets e valores dos dados ficam como estão.`
  );
}
