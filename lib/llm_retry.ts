import type { LanguageModelV4, LanguageModelV4StreamPart, LanguageModelV4ToolChoice } from "@ai-sdk/provider";

/**
 * Passos com ferramenta obrigatória (triagem, plano de análise): modelos gratuitos às vezes
 * respondem em texto em vez de chamar a ferramenta, e o SDK interrompe a resposta com
 * ToolChoiceViolationError ("Não foi possível responder agora"). Aqui a resposta desses passos é
 * conferida antes de seguir: sem a chamada exigida, tenta de novo no mesmo grupo de modelos e
 * depois nos próximos da ordem. Os demais passos não passam por aqui e seguem em streaming.
 * Sem "server-only" e sem provedor, para ser testável com um modelo simulado.
 */

type StreamResult = Awaited<ReturnType<LanguageModelV4["doStream"]>>;
type GenerateResult = Awaited<ReturnType<LanguageModelV4["doGenerate"]>>;

/**
 * Respostas completas aceitas por passo: cada uma custa uma chamada inteira, e o turno tem 60 s.
 * Um erro de grupo (modelo fora do catálogo, cota, crédito) volta em milissegundos e não conta:
 * conta só a resposta que chegou sem a ferramenta exigida.
 */
export const MAX_TOOL_ATTEMPTS = 3;

export type Attempt<T> = {
  /** Grupo de modelos da tentativa: depois de um erro do grupo, as próximas dele são puladas. */
  key: string;
  run: () => PromiseLike<T>;
};

export function enforcesTool(choice: LanguageModelV4ToolChoice | undefined): boolean {
  return choice?.type === "required" || choice?.type === "tool";
}

/** A resposta atende a escolha de ferramenta? */
export function meetsToolChoice(choice: LanguageModelV4ToolChoice | undefined, called: string[]): boolean {
  if (choice?.type === "required") return called.length > 0;
  if (choice?.type === "tool") return called.includes(choice.toolName);
  return true;
}

/**
 * Ordem das tentativas: o primeiro grupo duas vezes (a falha sem ferramenta costuma ser ocasional)
 * e depois todos os seguintes. O teto vale para respostas recebidas (MAX_TOOL_ATTEMPTS), não para
 * grupos: antes, um primeiro modelo fora do ar gastava duas das três vagas e os gratuitos do fim da
 * lista nunca eram tentados.
 */
export function attemptOrder<G>(groups: G[]): G[] {
  return groups.length ? [groups[0], ...groups] : [];
}

async function drain(stream: ReadableStream<LanguageModelV4StreamPart>): Promise<LanguageModelV4StreamPart[]> {
  const parts: LanguageModelV4StreamPart[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
  }
}

function replay(parts: LanguageModelV4StreamPart[]): ReadableStream<LanguageModelV4StreamPart> {
  return new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(p);
      controller.close();
    },
  });
}

const toolNames = (parts: { type: string; toolName?: string }[]) => parts.flatMap((p) => (p.type === "tool-call" && p.toolName ? [p.toolName] : []));

type Log = (attempt: number, reason: string) => void;

/**
 * Primeira tentativa cuja resposta tem a ferramenta exigida, já inteira (repassada como stream).
 * Se nenhuma tiver, devolve a última resposta recebida, e o SDK acusa o mesmo erro de antes;
 * se nenhuma tentativa respondeu, relança o último erro.
 */
export async function streamWithToolCheck(
  attempts: Attempt<StreamResult>[],
  choice: LanguageModelV4ToolChoice | undefined,
  { signal, log, max = MAX_TOOL_ATTEMPTS }: { signal?: AbortSignal; log?: Log; max?: number } = {},
): Promise<StreamResult> {
  let last: { result: StreamResult; parts: LanguageModelV4StreamPart[] } | null = null;
  let lastError: unknown;
  let answered = 0;
  const failed = new Set<string>();
  for (const [i, a] of attempts.entries()) {
    if (signal?.aborted || answered >= max) break;
    if (failed.has(a.key)) continue;
    let result: StreamResult;
    let parts: LanguageModelV4StreamPart[];
    try {
      result = await a.run();
      parts = await drain(result.stream);
    } catch (error) {
      lastError = error;
      failed.add(a.key);
      log?.(i + 1, error instanceof Error ? error.message : String(error));
      continue;
    }
    if (!parts.some((p) => p.type === "error") && meetsToolChoice(choice, toolNames(parts))) {
      return { ...result, stream: replay(parts) };
    }
    answered++;
    last = { result, parts };
    log?.(i + 1, parts.some((p) => p.type === "error") ? "erro no stream" : "sem a ferramenta exigida");
  }
  if (last) return { ...last.result, stream: replay(last.parts) };
  throw lastError ?? new Error("Nenhuma tentativa de modelo foi feita.");
}

/** O mesmo para chamadas sem streaming. */
export async function generateWithToolCheck(
  attempts: Attempt<GenerateResult>[],
  choice: LanguageModelV4ToolChoice | undefined,
  { signal, log, max = MAX_TOOL_ATTEMPTS }: { signal?: AbortSignal; log?: Log; max?: number } = {},
): Promise<GenerateResult> {
  let last: GenerateResult | null = null;
  let lastError: unknown;
  let answered = 0;
  const failed = new Set<string>();
  for (const [i, a] of attempts.entries()) {
    if (signal?.aborted || answered >= max) break;
    if (failed.has(a.key)) continue;
    try {
      const result = await a.run();
      if (meetsToolChoice(choice, toolNames(result.content as { type: string; toolName?: string }[]))) return result;
      answered++;
      last = result;
      log?.(i + 1, "sem a ferramenta exigida");
    } catch (error) {
      lastError = error;
      failed.add(a.key);
      log?.(i + 1, error instanceof Error ? error.message : String(error));
    }
  }
  if (last) return last;
  throw lastError ?? new Error("Nenhuma tentativa de modelo foi feita.");
}
