"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIDataTypes, type UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";

import { trimHistory } from "@/lib/chat/history";
import type { AgentUITools } from "@/lib/tools";

import { TOOL_COMPONENTS, TOOL_LABELS } from "../tools/registry";
import { Markdown } from "./Markdown";

type ChatMessage = UIMessage<unknown, UIDataTypes, AgentUITools>;
type ToolName = keyof AgentUITools;

const EXAMPLES = [
  "Quais wards tiveram mais cortes de vala em 2025, por km de via?",
  "Como evoluíram os alvarás de construção emitidos por mês em 2026?",
  "Onde se concentram os cortes de vala da Enbridge Gas este ano?",
  "Quantos projetos de recapeamento há em 2026, comparado a 2025?",
  "Cortes de vala acontecem em vias recém-recapeadas mais do que o acaso explica?",
  "Quais dados existem sobre pontes?",
];

type Ctx = { onAsk: (p: string) => void; onDraft: (t: string) => void };

function ToolPart({ part, ctx }: { part: ChatMessage["parts"][number]; ctx: Ctx }) {
  if (!part.type.startsWith("tool-")) return null;
  const name = part.type.slice(5) as ToolName;
  const p = part as { state: string; output?: unknown; errorText?: string };
  if (!(name in TOOL_COMPONENTS)) return null;
  if (p.state === "output-available") {
    const render = TOOL_COMPONENTS[name] as (o: unknown, ctx: Ctx) => React.ReactNode;
    return <>{render(p.output, ctx)}</>;
  }
  if (p.state === "output-error") {
    return <p className="my-1 text-xs text-muted">{TOOL_LABELS[name]}: não deu certo ({p.errorText}).</p>;
  }
  return <p className="my-1 animate-pulse text-xs text-muted">{TOOL_LABELS[name]}...</p>;
}

/** A rota responde {ok:false, error}; mostra só a frase. */
function errorText(message: string): string {
  try {
    const parsed = JSON.parse(message) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
  } catch {
    // não era JSON
  }
  return message;
}

export function ChatApp({ models }: { models: string[] }) {
  const [model, setModel] = useState(models[0] ?? "");
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const [transport] = useState(
    () =>
      new DefaultChatTransport<ChatMessage>({
        api: "/api/chat",
        // Envia só o fim da conversa que cabe no limite; a tela continua com tudo.
        prepareSendMessagesRequest: ({ messages, body }) => ({ body: { ...body, messages: trimHistory(messages) } }),
      }),
  );
  const { messages, sendMessage, status, stop, error, setMessages } = useChat<ChatMessage>({ transport });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const ask = (text: string) => {
    if (!text.trim() || busy) return;
    // O modelo escolhido vai em cada envio; o servidor usa os demais como reserva.
    sendMessage({ text: text.trim() }, { body: { model } });
    setInput("");
  };

  const inputRef = useRef<HTMLInputElement>(null);
  const ctx: Ctx = {
    onAsk: ask,
    onDraft: (text) => {
      setInput(text);
      inputRef.current?.focus();
    },
  };

  return (
    <div className="mx-auto flex h-dvh w-full max-w-4xl flex-col px-4">
      <header className="flex items-center justify-between gap-2 border-b border-border py-3">
        <div>
          <h1 className="text-base font-semibold">Toronto Data Insights</h1>
          <p className="text-xs text-muted">Dados abertos de Toronto cruzados por célula H3, ward e mês. Respostas descritivas.</p>
        </div>
        <div className="flex items-center gap-2">
          {messages.length > 0 && (
            <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => setMessages([])} disabled={busy}>
              Nova conversa
            </button>
          )}
          <label className="text-xs text-muted">
            <span className="sr-only">Modelo</span>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="max-w-48 rounded border border-border bg-background px-1 py-0.5 text-xs"
              title="Modelo principal; os demais entram como reserva automática"
            >
              {models.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto py-4 text-sm">
        {messages.length === 0 && (
          <div className="mt-8 space-y-3">
            <p className="text-muted">Pergunte sobre alvarás, cortes de vala, recapeamento, pontes ou projetos de capital. Exemplos:</p>
            <div className="flex flex-col items-start gap-2">
              {EXAMPLES.map((q) => (
                <button key={q} type="button" onClick={() => ask(q)} className="rounded-md border border-border px-3 py-1.5 text-left text-xs hover:border-accent">
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "my-3 flex justify-end" : "my-3"}>
            <div className={m.role === "user" ? "max-w-[80%] rounded-lg bg-panel px-3 py-2" : "w-full"}>
              {m.parts.map((part, i) =>
                part.type === "text" ? <Markdown key={i} text={part.text} /> : <ToolPart key={i} part={part} ctx={ctx} />,
              )}
            </div>
          </div>
        ))}
        {status === "submitted" && <p className="animate-pulse text-xs text-muted">Pensando...</p>}
        {error && (
          <p role="alert" className="my-2 text-xs text-red-600">
            Erro: {errorText(error.message)}{" "}
            <button type="button" className="underline" onClick={() => setMessages([])}>
              Começar nova conversa
            </button>
          </p>
        )}
        <div ref={endRef} />
      </main>

      <form
        className="flex gap-2 border-t border-border py-3"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Faça uma pergunta sobre os dados de Toronto"
          className="flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-accent"
          maxLength={1000}
        />
        {busy ? (
          <button type="button" onClick={() => stop()} className="rounded-md border border-border px-4 text-sm">
            Parar
          </button>
        ) : (
          <button type="submit" disabled={!input.trim()} className="rounded-md bg-accent px-4 text-sm text-white disabled:opacity-50">
            Enviar
          </button>
        )}
      </form>
    </div>
  );
}
