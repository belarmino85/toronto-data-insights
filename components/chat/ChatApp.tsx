"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIDataTypes, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { trimHistory } from "@/lib/chat/history";
import type { FeedbackReason } from "@/lib/events";
import { CONVERSATION_KEY, fromSaved, researchStep, STEPS, toSave, type Step } from "@/lib/chat/persist";
import { suggestFontes, type Ficha, type FichaConcept, type FonteSugerida } from "@/lib/chat/fontes";

/** Curadas primeiro: nas sugestões, a fonte com dicionário revisado vence a automática. */
const byOrigin = (fs: Ficha[]) => [...fs.filter((f) => f.origin !== "study"), ...fs.filter((f) => f.origin === "study")];
import { describeRecorte } from "@/lib/chat/recorte";
import { m as msg } from "@/lib/i18n";
import { dateFormat, nowStamp } from "@/lib/i18n/format";
import { versionDate } from "@/lib/db/version";
import { entryFromTool, NOTEBOOK_TOOLS, recorteOfOutput } from "@/lib/notebook";
import { artifactFromResult } from "@/lib/study/artifact";
import type { AgentUITools } from "@/lib/tools";
import type { QueryDataOutput } from "@/lib/tools/query_data";

import { FontesBar } from "../study/FontesBar";
import { FontesSugeridas } from "../study/FontesSugeridas";
import { RecorteBar } from "../study/RecorteBar";
import { fontesFromSearch, pinEntry, recorteFromSearch, setFontes, setPanel, upsertArtifact, useNotebook, usePanel, usePersona, useRecorteSearch, type PanelTab } from "../study/stores";
import { StudyPanel } from "../study/StudyPanel";
import { useI18n } from "../i18n";
import { LangSwitch } from "../study/LangSwitch";
import { ThemeToggle } from "../study/ThemeToggle";
import { PersonaSwitch } from "../study/PersonaSwitch";
import { TOOL_COMPONENTS, TOOL_LABELS } from "../tools/registry";
import { Markdown } from "./Markdown";

const TAB_LABEL: Record<PanelTab, string> = { mapa: msg("Mapa"), dados: msg("Dados"), artefatos: msg("Artefatos"), caderno: msg("Caderno") };

type ChatMessage = UIMessage<unknown, UIDataTypes, AgentUITools>;
type ToolName = keyof AgentUITools;

const EXAMPLES = [
  msg("Quais wards tiveram mais cortes de vala em 2025, por km de via?"),
  msg("Como evoluíram os alvarás de construção emitidos por mês em 2026?"),
  msg("Onde se concentram os cortes de vala da Enbridge Gas este ano?"),
  msg("Quantos projetos de recapeamento há em 2026, comparado a 2025?"),
  msg("Cortes de vala acontecem em vias recém-recapeadas mais do que o acaso explica?"),
  msg("Quais dados existem sobre pontes?"),
];

type Ctx = { onAsk: (p: string) => void; onDraft: (t: string) => void; onContext: (token: string) => void };

/** Mensagem só de contexto (ajuste por clique): vai ao servidor no histórico, não aparece na tela. */
const isContextOnly = (m: { metadata?: unknown }) => Boolean((m.metadata as { ajuste?: unknown } | undefined)?.ajuste);

const STEP_LABEL: Record<Step, string> = {
  descobrir: msg("Descobrir"),
  consultar: msg("Consultar"),
  cruzar: msg("Cruzar fontes"),
  testar: msg("Testar hipótese"),
  sintetizar: msg("Sintetizar"),
};

/** Faixa com a etapa do estudo, decidida por regras sobre a conversa e o caderno. */
function StepStrip({ step }: { step: Step }) {
  const { t } = useI18n();
  const at = STEPS.indexOf(step);
  return (
    <ol className="flex flex-wrap items-center gap-1 pt-2 text-[11px]" aria-label={t("Etapa do estudo")}>
      {STEPS.map((s, i) => (
        <li
          key={s}
          aria-current={i === at ? "step" : undefined}
          className={`rounded-full px-2 py-0.5 ${i === at ? "bg-accent text-white" : i < at ? "bg-panel text-foreground" : "text-muted"}`}
        >
          {t(STEP_LABEL[s])}
        </li>
      ))}
    </ol>
  );
}
type Pin = { id: string; question: string; pinned: boolean; onPin: (tool: string, output: unknown) => void; onArtifact: (output: QueryDataOutput) => void };

/** Aviso da conferência automática: números do texto que não aparecem nos resultados do turno. */
function UnmatchedNumbers({ metadata }: { metadata: unknown }) {
  const { t } = useI18n();
  const g = (metadata as { grounding?: { unmatched?: unknown; causal?: unknown } } | undefined)?.grounding;
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((v): v is string => typeof v === "string").slice(0, 5) : []);
  const values = strings(g?.unmatched);
  const causal = strings(g?.causal);
  if (!values.length && !causal.length) return null;
  return (
    <>
      {values.length > 0 && (
        <p className="mt-1 text-xs text-muted">
          {t("Conferência automática: {lista} não aparece nos resultados consultados nesta resposta (pode ser um cálculo derivado). Confira antes de usar.", { lista: values.join("; ") })}
        </p>
      )}
      {causal.length > 0 && (
        <p className="mt-1 text-xs text-muted">
          {t("Conferência automática: o texto usa linguagem de causa ({termos}). Os dados mostram no máximo associação, nunca causa.", { termos: causal.join(", ") })}
        </p>
      )}
    </>
  );
}

const FEEDBACK_REASONS: { code: FeedbackReason; label: string }[] = [
  { code: "numero_errado", label: msg("Número errado") },
  { code: "nao_respondeu", label: msg("Não respondeu à pergunta") },
  { code: "fonte_errada", label: msg("Fonte errada") },
  { code: "confuso", label: msg("Difícil de entender") },
  { code: "outro", label: msg("Outro motivo") },
];

/** Útil / não útil por resposta (P1-10): vira um evento no log, ligado ao turno, sem texto. */
function Feedback({ metadata }: { metadata: unknown }) {
  const { t, lang } = useI18n();
  const turn = (metadata as { turn?: unknown } | undefined)?.turn;
  const [state, setState] = useState<"idle" | "why" | "sent">("idle");
  if (typeof turn !== "string") return null;
  const send = (useful: boolean, reason: FeedbackReason | null = null) => {
    setState("sent");
    fetch("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json", "x-lang": lang },
      body: JSON.stringify({ turn, useful, reason }),
    }).catch(() => {});
  };
  if (state === "sent") return <p className="mt-1 text-[11px] text-muted">{t("Obrigado pelo retorno.")}</p>;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
      {state === "idle" ? (
        <>
          <span>{t("Esta resposta foi útil?")}</span>
          <button type="button" className="rounded border border-border px-1.5 hover:text-foreground" onClick={() => send(true)}>
            {t("Útil")}
          </button>
          <button type="button" className="rounded border border-border px-1.5 hover:text-foreground" onClick={() => setState("why")}>
            {t("Não útil")}
          </button>
        </>
      ) : (
        <>
          <span>{t("O que faltou?")}</span>
          {FEEDBACK_REASONS.map((r) => (
            <button key={r.code} type="button" className="rounded border border-border px-1.5 hover:text-foreground" onClick={() => send(false, r.code)}>
              {t(r.label)}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

function ToolPart({ part, ctx, pin }: { part: ChatMessage["parts"][number]; ctx: Ctx; pin: Pin }) {
  const { t, lang } = useI18n();
  if (!part.type.startsWith("tool-")) return null;
  const name = part.type.slice(5) as ToolName;
  const p = part as { state: string; output?: unknown; errorText?: string };
  if (!(name in TOOL_COMPONENTS)) return null;
  if (p.state === "output-available") {
    const render = TOOL_COMPONENTS[name] as (o: unknown, ctx: Ctx) => React.ReactNode;
    const pinnable = (NOTEBOOK_TOOLS as readonly string[]).includes(name);
    const published = versionDate((p.output as { dataVersion?: string } | null)?.dataVersion);
    return (
      <>
        {render(p.output, ctx)}
        {pinnable && (
          <div className="-mt-1 mb-2 flex items-center justify-end gap-1">
            {published && (
              <span className="mr-auto text-xs text-muted" title={(p.output as { dataVersion?: string }).dataVersion}>
                {t("Dados de {data}", { data: dateFormat(lang, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(`${published}T00:00:00Z`)) })}
              </span>
            )}
            {name === "query_data" && (
              <button
                type="button"
                onClick={() => pin.onArtifact(p.output as QueryDataOutput)}
                className="rounded-md px-2 py-1 text-xs text-muted hover:text-foreground"
              >
                {t("Abrir como artefato")}
              </button>
            )}
            <button
              type="button"
              disabled={pin.pinned}
              onClick={() => pin.onPin(name, p.output)}
              className="rounded-md px-2 py-1 text-xs text-muted hover:text-foreground disabled:cursor-default disabled:hover:text-muted"
            >
              {pin.pinned ? t("Fixado no caderno") : t("Fixar no caderno")}
            </button>
          </div>
        )}
      </>
    );
  }
  if (p.state === "output-error") {
    return <p className="my-1 text-xs text-muted">{t("{ferramenta}: não deu certo ({erro}).", { ferramenta: t(TOOL_LABELS[name]), erro: p.errorText ?? "" })}</p>;
  }
  return <p className="my-1 animate-pulse text-xs text-muted">{t(TOOL_LABELS[name])}...</p>;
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
  const { t, lang } = useI18n();
  const [model, setModel] = useState(models[0] ?? "");
  const [input, setInput] = useState("");
  const [wards, setWards] = useState<{ ward: string; name: string }[]>([]);
  const panel = usePanel();
  const [notice, setNotice] = useState<string | null>(null);
  const notebook = useNotebook();
  const persona = usePersona();
  const pinnedIds = useMemo(() => new Set(notebook.map((e) => e.id)), [notebook]);
  const search = useRecorteSearch();
  const recorte = recorteFromSearch(search);
  const [estudo, setEstudo] = useState<{ fichas: Ficha[]; eixos: string[]; concepts: FichaConcept[] }>({ fichas: [], eixos: [], concepts: [] });
  const selected = useMemo(() => {
    const names = fontesFromSearch(search);
    // Antes de a lista chegar, vale o que está na URL; depois, só o que existe no catálogo.
    return estudo.fichas.length ? names.filter((n) => estudo.fichas.some((f) => f.name === n)) : names;
  }, [search, estudo.fichas]);
  const [pending, setPending] = useState<{ text: string; sugestoes: FonteSugerida[] } | null>(null);
  /** fontes sugeridas que o usuário dispensou ("Seguir sem") nesta conversa */
  const dismissed = useRef({ names: new Set<string>(), terms: new Set<string>() });
  const wardName = useCallback((w: string) => wards.find((x) => x.ward === w)?.name ?? null, [wards]);
  const endRef = useRef<HTMLDivElement>(null);

  const [transport] = useState(
    () =>
      new DefaultChatTransport<ChatMessage>({
        api: "/api/chat",
        // O idioma da página vai em cada envio: respostas, triagem e avisos saem nele.
        headers: { "x-lang": lang },
        // Envia só o fim da conversa que cabe no limite; a tela continua com tudo.
        prepareSendMessagesRequest: ({ messages, body }) => ({ body: { ...body, messages: trimHistory(messages) } }),
      }),
  );
  const { messages, sendMessage, status, stop, error, setMessages } = useChat<ChatMessage>({ transport });
  const newConversation = () => {
    dismissed.current = { names: new Set(), terms: new Set() };
    setMessages([]);
  };
  const busy = status === "submitted" || status === "streaming";

  // Conversa guardada no navegador (P1-07): restaura ao abrir e grava quando a resposta termina.
  // A gravação ignora a lista vazia do primeiro render: senão apagaria a conversa guardada antes
  // de a restauração chegar à tela.
  const restored = useRef(false);
  const firstSave = useRef(true);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const saved = fromSaved<ChatMessage>(localStorage.getItem(CONVERSATION_KEY));
      if (saved.length) setMessages(saved);
    } catch {
      // sem localStorage: a conversa vale só nesta visita
    }
  }, [setMessages]);
  useEffect(() => {
    if (!restored.current || busy) return;
    if (firstSave.current) {
      firstSave.current = false;
      if (messages.length === 0) return;
    }
    try {
      const text = messages.length ? toSave(messages) : null;
      if (text) localStorage.setItem(CONVERSATION_KEY, text);
      else localStorage.removeItem(CONVERSATION_KEY);
    } catch {
      // cheio ou indisponível: segue sem guardar
    }
  }, [messages, busy]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pending]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/fontes?lang=${lang}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { fontes?: Ficha[]; eixos?: string[]; concepts?: FichaConcept[] } | null) => {
        if (alive && j?.fontes) setEstudo({ fichas: j.fontes, eixos: j.eixos ?? [], concepts: j.concepts ?? [] });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [lang]);

  const ask = (text: string, opts: { fontes?: string[]; skipCheck?: boolean } = {}) => {
    if (!text.trim() || busy) return;
    const fontes = opts.fontes ?? selected;
    // Com fontes escolhidas, uma pergunta que parece usar outra fonte passa antes pelo cartão.
    if (!opts.skipCheck && fontes.length) {
      const sugestoes = suggestFontes(text, byOrigin(estudo.fichas), fontes, 3, dismissed.current);
      if (sugestoes.length) {
        setPending({ text: text.trim(), sugestoes });
        setInput("");
        return;
      }
    }
    // O modelo escolhido vai em cada envio; o servidor usa os demais como reserva.
    // O recorte e as fontes do topo vão junto; o servidor valida os dois.
    sendMessage({ text: text.trim() }, { body: { model, recorte, fontes } });
    setPending(null);
    setInput("");
  };
  const hint = selected.length === 0 && input.trim().length > 3 ? suggestFontes(input, byOrigin(estudo.fichas), []) : [];

  const inputRef = useRef<HTMLInputElement>(null);
  const ctx: Ctx = {
    onAsk: ask,
    onContext: (token) =>
      setMessages((prev) => [...prev, { id: `ajuste-${Date.now().toString(36)}`, role: "assistant", parts: [], metadata: { ctx: token, ajuste: true } }]),
    onDraft: (text) => {
      setInput(text);
      inputRef.current?.focus();
    },
  };

  const pinFor = (id: string, question: string): Pin => ({
    id,
    question,
    pinned: pinnedIds.has(id),
    onPin: (tool, output) => {
      const entry = entryFromTool(tool, output, {
        id,
        question,
        at: nowStamp(lang),
        recorte: describeRecorte(recorteOfOutput(output), wardName, lang),
      });
      if (!entry) return;
      setNotice(pinEntry(entry) ? t("Fixado no caderno.") : t("O navegador não tem espaço para guardar mais itens: remova alguns do caderno."));
    },
    onArtifact: (output) => {
      const a = artifactFromResult(`a${Date.now().toString(36)}`, output.purpose, output.spec, recorte, nowStamp(lang));
      if (!upsertArtifact(a)) {
        setNotice(t("O navegador não tem espaço para guardar mais artefatos."));
        return;
      }
      setPanel({ open: true, tab: "artefatos", active: a.id });
    },
  });
  const openTab = (tab: PanelTab) => setPanel(panel.open && panel.tab === tab ? { open: false } : { open: true, tab });
  const questionBefore = (index: number) => {
    for (let i = index - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "user") return m.parts.map((x) => (x.type === "text" ? x.text : "")).join(" ").trim();
    }
    return "";
  };

  return (
    <div className="flex h-dvh w-full">
    <div className="mx-auto flex h-dvh w-full min-w-0 max-w-4xl flex-1 flex-col px-4">
      <header className="flex flex-col gap-2 border-b border-border py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold">Toronto Data Insights</h1>
          <p className="text-xs text-muted">{t("Dados abertos de Toronto cruzados por célula H3, ward e mês. Respostas descritivas.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {messages.length > 0 && (
            <button type="button" className="text-xs text-muted hover:text-foreground" onClick={newConversation} disabled={busy}>
              {t("Nova conversa")}
            </button>
          )}
          <PersonaSwitch />
          {persona !== "simples" && (
          <label className="text-xs text-muted">
            <span className="sr-only">{t("Modelo")}</span>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="max-w-48 rounded border border-border bg-background px-1 py-0.5 text-xs"
              title={t("Modelo principal; os demais entram como reserva automática")}
            >
              {models.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          )}
          <LangSwitch />
          <ThemeToggle />
          <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label={t("Painel do estudo")}>
            {(["mapa", "dados", "artefatos", "caderno"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={panel.open && panel.tab === tab}
                onClick={() => openTab(tab)}
                className={`flex h-8 items-center gap-1.5 border-l border-border px-2 text-xs first:border-l-0 ${panel.open && panel.tab === tab ? "bg-panel text-foreground" : "text-muted hover:text-foreground"}`}
              >
                {t(TAB_LABEL[tab])}
                {tab === "caderno" && <span className="min-w-5 rounded-full bg-panel px-1.5 text-center text-[11px] text-muted">{notebook.length}</span>}
              </button>
            ))}
          </div>
        </div>
        </div>
        <RecorteBar wards={wards} onWards={setWards} />
        <FontesBar fichas={estudo.fichas} eixos={estudo.eixos} concepts={estudo.concepts} selected={selected} />
      </header>

      <main className="flex-1 overflow-y-auto py-4 text-sm">
        {messages.length === 0 && (
          <div className="mt-8 space-y-3">
            <p className="text-muted">{t("Pergunte sobre alvarás, cortes de vala, recapeamento, pontes ou projetos de capital. Exemplos:")}</p>
            <div className="flex flex-col items-start gap-2">
              {EXAMPLES.map((q) => (
                <button key={q} type="button" onClick={() => ask(t(q))} className="rounded-md border border-border px-3 py-1.5 text-left text-xs hover:border-accent">
                  {t(q)}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, mi) => isContextOnly(m) ? null : (
          <div key={m.id} className={m.role === "user" ? "my-3 flex justify-end" : "my-3"}>
            <div className={m.role === "user" ? "max-w-[80%] rounded-lg bg-panel px-3 py-2" : "w-full"}>
              {m.parts.map((part, i) =>
                part.type === "text" ? (
                  <Markdown key={i} text={part.text} />
                ) : (
                  <ToolPart key={i} part={part} ctx={ctx} pin={pinFor(`${m.id}:${i}`, questionBefore(mi))} />
                ),
              )}
              {m.role === "assistant" && <UnmatchedNumbers metadata={m.metadata} />}
              {m.role === "assistant" && !(busy && mi === messages.length - 1) && <Feedback metadata={m.metadata} />}
            </div>
          </div>
        ))}
        {status === "submitted" && <p className="animate-pulse text-xs text-muted">{t("Pensando...")}</p>}
        {error && (
          <p role="alert" className="my-2 text-xs text-red-600">
            {t("Erro:")} {errorText(error.message)}{" "}
            <button type="button" className="underline" onClick={newConversation}>
              {t("Começar nova conversa")}
            </button>
          </p>
        )}
        {pending && (
          <FontesSugeridas
            key={pending.text}
            question={pending.text}
            sugestoes={pending.sugestoes}
            selected={selected}
            onConfirm={(add) => {
              const next = [...selected, ...add];
              setFontes(next);
              ask(pending.text, { fontes: next, skipCheck: true });
            }}
            onSkip={() => {
              // "Seguir sem": essas fontes não voltam a ser sugeridas nesta conversa.
              for (const s of pending.sugestoes) {
                dismissed.current.names.add(s.name);
                dismissed.current.terms.add(s.hit);
              }
              ask(pending.text, { skipCheck: true });
            }}
            onCancel={() => {
              setInput(pending.text);
              setPending(null);
            }}
          />
        )}
        <div ref={endRef} />
      </main>

      {notice && (
        <p role="status" className="flex items-center justify-between gap-2 pb-1 text-xs text-muted">
          {notice}
          <button type="button" className="underline" onClick={() => setNotice(null)}>
            Ok
          </button>
        </p>
      )}
      {hint.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 pt-2 text-xs text-muted">
          {t("Montar o estudo com:")}
          {hint.map((s) => (
            <button
              key={s.name}
              type="button"
              title={t("a pergunta fala em \"{termo}\"", { termo: s.hit })}
              className="rounded-full border border-dashed border-border px-2 py-0.5 text-foreground hover:border-accent"
              onClick={() => setFontes([...selected, s.name])}
            >
              + {s.title}
            </button>
          ))}
        </p>
      )}
      {messages.length > 0 && <StepStrip step={researchStep(messages, notebook.length)} />}
      <p className="pt-2 text-[11px] text-muted">
        {t("Próximas perguntas:")} {describeRecorte(recorte.ward || recorte.from || recorte.to ? recorte : null, wardName, lang)} ·{" "}
        {selected.length ? (selected.length === 1 ? t("1 fonte do estudo") : t("{n} fontes do estudo", { n: selected.length })) : t("fontes curadas")}
      </p>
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
          placeholder={t("Faça uma pergunta sobre os dados de Toronto")}
          className="flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-accent"
          maxLength={1000}
        />
        {busy ? (
          <button type="button" onClick={() => stop()} className="rounded-md border border-border px-4 text-sm">
            {t("Parar")}
          </button>
        ) : (
          <button type="submit" disabled={!input.trim()} className="rounded-md bg-accent px-4 text-sm text-white disabled:opacity-50">
            {t("Enviar")}
          </button>
        )}
      </form>
    </div>
    {panel.open && (
      <StudyPanel fichas={estudo.fichas} selected={selected} recorte={recorte} wards={wards} wardName={wardName} onNotice={setNotice} />
    )}
    </div>
  );
}
