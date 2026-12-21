"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIDataTypes, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { trimHistory } from "@/lib/chat/history";
import type { FeedbackReason } from "@/lib/events";
import { CONVERSATION_KEY, fromSaved, researchStep, toSave, type Step } from "@/lib/chat/persist";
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

import { fold, mencaoEmCurso, selecoesCitadas, type Selecao } from "@/lib/study/selecao";

import { Sidebar } from "../layout/Sidebar";
import { IconBookmark, IconCheck, IconChevron, IconCrop, IconDatabase, IconSend, IconSteps, IconStop } from "../layout/icons";
import { FontesSugeridas } from "../study/FontesSugeridas";
import {
  fontesFromSearch,
  onPromptInsert,
  pinEntry,
  recorteFromSearch,
  resetStudy,
  setFontes,
  setPanel,
  upsertArtifact,
  useArtifacts,
  useLayout,
  useNotebook,
  usePersona,
  useRecorteSearch,
  useSelecoes,
} from "../study/stores";
import { StudyPanel } from "../study/StudyPanel";
import { useI18n } from "../i18n";
import { TOOL_COMPONENTS, TOOL_LABELS } from "../tools/registry";
import { Markdown } from "./Markdown";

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

// ---------------------------------------------------------------- etapas recolhidas

type Part = ChatMessage["parts"][number];
type ToolState = { state: string; output?: unknown; errorText?: string };

/**
 * Etapa interna (fica no "Processamento", fechado): leitura do catálogo, triagem que liberou a
 * pergunta, ferramenta em andamento ou com erro. Continua à vista o que é resultado ou pede ação:
 * triagem que bloqueou (traz alternativas), plano de análise (pede aprovação), gráficos e tabelas.
 */
function isProcess(part: Part): boolean {
  if (!part.type.startsWith("tool-")) return false;
  const name = part.type.slice(5);
  const p = part as ToolState;
  if (p.state !== "output-available") return true;
  if (name === "describe_catalog") return true;
  if (name === "triage_verdict") {
    const v = (p.output as { verdict?: string } | null)?.verdict;
    return v === "direto" || v === "estudo";
  }
  return false;
}

function stepLabel(part: Part, t: (k: string, v?: Record<string, string | number>) => string): string {
  const name = part.type.slice(5) as ToolName;
  const p = part as ToolState;
  if (p.state === "output-error") return t("{ferramenta}: não deu certo", { ferramenta: t(TOOL_LABELS[name]) });
  if (p.state !== "output-available") return `${t(TOOL_LABELS[name])}...`;
  if (name === "triage_verdict") return t("Triagem: {veredito}", { veredito: t((p.output as { verdictLabel: string }).verdictLabel) });
  if (name === "describe_catalog") return t("Fontes disponíveis consultadas");
  return t(TOOL_LABELS[name]);
}

/** Etapas internas de uma resposta, num bloco fechado; aberto, mostra cada cartão completo. */
function ProcessGroup({ parts, live, ctx, pin }: { parts: { part: Part; i: number }[]; live: boolean; ctx: Ctx; pin: (i: number) => Pin }) {
  const { t } = useI18n();
  if (!parts.length) return null;
  const labels = parts.map(({ part }) => stepLabel(part, t));
  const running = live ? parts.findLast(({ part }) => (part as ToolState).state !== "output-available" && (part as ToolState).state !== "output-error") : undefined;
  return (
    <details className="group mb-2 rounded-md border border-border/70 text-xs">
      <summary className="flex cursor-pointer select-none list-none items-center gap-2 px-2.5 py-1.5 text-muted hover:text-foreground">
        <IconSteps size={14} />
        <span className="font-medium">{parts.length === 1 ? t("Processamento (1 etapa)") : t("Processamento ({n} etapas)", { n: parts.length })}</span>
        <span className={`min-w-0 flex-1 truncate ${running ? "animate-pulse" : ""}`}>· {running ? stepLabel(running.part, t) : labels.join(" · ")}</span>
        <IconChevron dir="down" size={14} className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border/70 px-2.5 py-1">
        {parts.map(({ part, i }) => (
          <ToolPart key={i} part={part} ctx={ctx} pin={pin(i)} />
        ))}
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- campo de pergunta

/** Lista de seleções salvas ao digitar @, filtrada pelo que vem depois. */
function MentionList({ items, active, onPick }: { items: Selecao[]; active: number; onPick: (s: Selecao) => void }) {
  const { t, locale } = useI18n();
  return (
    <ul role="listbox" aria-label={t("Seleções salvas")} className="absolute bottom-full left-0 right-0 z-20 mb-2 max-h-60 overflow-y-auto rounded-lg border border-border bg-background p-1 shadow-xl">
      {items.length === 0 && <li className="px-2 py-1.5 text-xs text-muted">{t("Nenhuma seleção salva com esse nome. Salve uma na aba Dados.")}</li>}
      {items.map((s, i) => (
        <li key={s.id} role="option" aria-selected={i === active}>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(s);
            }}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${i === active ? "bg-panel" : "hover:bg-panel"}`}
          >
            <IconBookmark size={14} className="shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{s.nome}</span>
              <span className="block truncate text-muted">
                {s.fonte} · {t("{n} registros", { n: s.total.toLocaleString(locale) })}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const MAX_INPUT = 1000;

export function ChatApp({ models }: { models: string[] }) {
  const { t, lang, locale } = useI18n();
  const [model, setModel] = useState(models[0] ?? "");
  const [input, setInput] = useState("");
  const [wards, setWards] = useState<{ ward: string; name: string }[]>([]);
  const layout = useLayout();
  const [notice, setNotice] = useState<string | null>(null);
  const notebook = useNotebook();
  const persona = usePersona();
  const selecoes = useSelecoes();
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; query: string; active: number } | null>(null);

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
  const { messages, sendMessage, status, stop, error, setMessages, clearError } = useChat<ChatMessage>({ transport });
  const artifacts = useArtifacts();
  const busy = status === "submitted" || status === "streaming";
  // Nova conversa começa do zero: mensagens, erro, rascunho, fontes, recorte, artefatos e painel.
  // A conversa guardada no navegador sai pelo efeito de gravação abaixo (lista vazia).
  const newConversation = () => {
    if (busy) void stop();
    dismissed.current = { names: new Set(), terms: new Set() };
    setMessages([]);
    clearError();
    setPending(null);
    setInput("");
    setMention(null);
    setNotice(null);
    resetStudy();
  };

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

  // A caixa de texto cresce com o conteúdo, até um teto.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [input]);

  // "Citar no prompt" na aba Dados: o nome entra no fim do texto.
  useEffect(
    () =>
      onPromptInsert((text) => {
        setInput((cur) => `${cur}${cur && !cur.endsWith(" ") ? " " : ""}${text} `.slice(0, MAX_INPUT));
        requestAnimationFrame(() => {
          const el = inputRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        });
      }),
    [],
  );

  const citadas = useMemo(() => selecoesCitadas(input, selecoes), [input, selecoes]);

  const ask = (text: string, opts: { fontes?: string[]; skipCheck?: boolean } = {}) => {
    if (!text.trim() || busy) return;
    const fontes = opts.fontes ?? selected;
    const refs = selecoesCitadas(text, selecoes);
    // Com fontes escolhidas, uma pergunta que parece usar outra fonte passa antes pelo cartão.
    // Os nomes das seleções citadas saem da conferência: "Pontes boas" não pede outra fonte de pontes.
    if (!opts.skipCheck && fontes.length) {
      const semNomes = refs.reduce((acc, s) => acc.replace(new RegExp(s.nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " "), text);
      const sugestoes = suggestFontes(semNomes, byOrigin(estudo.fichas), fontes, 3, dismissed.current);
      if (sugestoes.length) {
        setPending({ text: text.trim(), sugestoes });
        setInput("");
        return;
      }
    }
    // O modelo escolhido vai em cada envio; o servidor usa os demais como reserva.
    // O recorte, as fontes, as seleções citadas e o modo vão junto; o servidor valida tudo.
    const body = {
      model,
      recorte,
      fontes,
      perfil: persona,
      selecoes: refs.map((s) => ({ nome: s.nome, spec: s.spec, total: s.total, dataVersion: s.dataVersion })),
    };
    sendMessage({ text: text.trim() }, { body });
    setPending(null);
    setInput("");
    setMention(null);
  };
  const hint = selected.length === 0 && input.trim().length > 3 ? suggestFontes(input, byOrigin(estudo.fichas), []) : [];

  const mentionItems = mention ? selecoes.filter((s) => fold(`${s.nome} ${s.fonte}`).includes(fold(mention.query))).slice(0, 8) : [];
  const pickMention = (s: Selecao) => {
    const el = inputRef.current;
    if (!mention || !el) return;
    const cursor = el.selectionStart ?? input.length;
    const next = `${input.slice(0, mention.start)}"${s.nome}" ${input.slice(cursor)}`.slice(0, MAX_INPUT);
    const at = mention.start + s.nome.length + 3;
    setInput(next);
    setMention(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at, at);
    });
  };
  const trackMention = (value: string, cursor: number) => {
    const m = mencaoEmCurso(value, cursor);
    setMention(m ? { ...m, active: 0 } : null);
  };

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
  const questionBefore = (index: number) => {
    for (let i = index - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "user") return m.parts.map((x) => (x.type === "text" ? x.text : "")).join(" ").trim();
    }
    return "";
  };

  const recorteOn = Boolean(recorte.ward || recorte.from || recorte.to);
  const step: Step | null = messages.length ? researchStep(messages, notebook.length) : null;
  const sidebarWidth = layout.sidebar ? 288 : 48;

  return (
    <div className="flex h-dvh w-full overflow-hidden">
      <Sidebar
        expanded={layout.sidebar}
        fichas={estudo.fichas}
        eixos={estudo.eixos}
        concepts={estudo.concepts}
        selected={selected}
        wards={wards}
        onWards={setWards}
        recorte={recorte}
        canReset={messages.length > 0 || selected.length > 0 || recorteOn || artifacts.length > 0 || pending !== null || error !== undefined}
        onNewConversation={newConversation}
      />

      <div className="@container flex min-w-0 flex-1 flex-col">
        <main className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 text-sm sm:px-6">
            {messages.length === 0 && (
              <div className="mt-6 space-y-6 sm:mt-12">
                <div>
                  <h1 className="text-xl font-semibold">{t("O que você quer investigar?")}</h1>
                  <p className="mt-1 text-muted">{t("Pergunte sobre colisões e tráfego, atrasos da TTC, crimes, incêndios, alvarás e zoneamento, inspeções sanitárias, obras viárias ou árvores de rua.")}</p>
                </div>
                <ol className="grid gap-2 text-xs @2xl:grid-cols-3">
                  {[
                    { n: 1, label: t("Escolha as fontes"), done: selected.length > 0 },
                    { n: 2, label: t("Ajuste região e período"), done: recorteOn },
                    { n: 3, label: t("Pergunte ou cite uma seleção com @"), done: false },
                  ].map((s) => (
                    <li key={s.n} className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${s.done ? "border-accent/50 text-foreground" : "border-border text-muted"}`}>
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${s.done ? "bg-accent text-white" : "bg-panel"}`}>{s.done ? <IconCheck size={12} /> : s.n}</span>
                      {s.label}
                    </li>
                  ))}
                </ol>
                <div>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">{t("Exemplos")}</p>
                  <div className="grid gap-2 @xl:grid-cols-2">
                    {EXAMPLES.map((q) => (
                      <button key={q} type="button" onClick={() => ask(t(q))} className="rounded-lg border border-border px-3 py-2.5 text-left text-xs leading-relaxed hover:border-accent hover:bg-panel/50">
                        {t(q)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {messages.map((m, mi) => {
              if (isContextOnly(m)) return null;
              if (m.role === "user") {
                return (
                  <div key={m.id} className="my-4 flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-panel px-3.5 py-2">
                      {m.parts.map((part, i) => (part.type === "text" ? <span key={i}>{part.text}</span> : null))}
                    </div>
                  </div>
                );
              }
              const live = busy && mi === messages.length - 1;
              const indexed = m.parts.map((part, i) => ({ part, i }));
              const process = indexed.filter(({ part }) => isProcess(part));
              const pin = (i: number) => pinFor(`${m.id}:${i}`, questionBefore(mi));
              return (
                <div key={m.id} className="my-5">
                  <ProcessGroup parts={process} live={live} ctx={ctx} pin={pin} />
                  {indexed.map(({ part, i }) =>
                    isProcess(part) ? null : part.type === "text" ? <Markdown key={i} text={part.text} /> : <ToolPart key={i} part={part} ctx={ctx} pin={pin(i)} />,
                  )}
                  <UnmatchedNumbers metadata={m.metadata} />
                  {!live && <Feedback metadata={m.metadata} />}
                </div>
              );
            })}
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
                  // "Seguir sem": essas fontes e o termo não voltam a ser sugeridos nesta conversa.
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
          </div>
        </main>

        <div className="mx-auto w-full max-w-3xl px-4 pb-3 sm:px-6">
          {notice && (
            <p role="status" className="mb-2 flex items-center justify-between gap-2 rounded-md bg-panel px-3 py-1.5 text-xs">
              {notice}
              <button type="button" className="text-muted underline hover:text-foreground" onClick={() => setNotice(null)}>
                Ok
              </button>
            </p>
          )}
          {hint.length > 0 && (
            <p className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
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
          <form
            className="relative rounded-2xl border border-border bg-background shadow-sm transition-colors focus-within:border-accent"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            {mention && <MentionList items={mentionItems} active={mention.active} onPick={pickMention} />}
            {citadas.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-3 pt-2.5" aria-label={t("Seleções citadas")}>
                {citadas.map((s) => (
                  <span key={s.id} className="flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] text-foreground" title={s.criterios}>
                    <IconBookmark size={12} className="text-accent" />
                    {s.nome}
                    <span className="text-muted">
                      · {s.fonte} · {s.total.toLocaleString(locale)}
                    </span>
                  </span>
                ))}
              </div>
            )}
            <textarea
              ref={inputRef}
              value={input}
              rows={1}
              onChange={(e) => {
                setInput(e.target.value);
                trackMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
              }}
              onClick={(e) => trackMention(input, e.currentTarget.selectionStart ?? input.length)}
              onBlur={() => setMention(null)}
              onKeyDown={(e) => {
                if (mention && mentionItems.length) {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const d = e.key === "ArrowDown" ? 1 : -1;
                    setMention({ ...mention, active: (mention.active + d + mentionItems.length) % mentionItems.length });
                    return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    pickMention(mentionItems[mention.active]);
                    return;
                  }
                }
                if (e.key === "Escape" && mention) {
                  setMention(null);
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  ask(input);
                }
              }}
              placeholder={selecoes.length ? t("Faça uma pergunta. Use @ para citar uma seleção salva.") : t("Faça uma pergunta sobre os dados de Toronto")}
              aria-label={t("Faça uma pergunta sobre os dados de Toronto")}
              className="block max-h-56 w-full resize-none bg-transparent px-4 pb-1 pt-3 text-sm outline-none placeholder:text-muted"
              maxLength={MAX_INPUT}
            />
            <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] text-muted">
                <span className="flex items-center gap-1 rounded-full px-1.5 py-0.5" title={t("Recorte das próximas perguntas")}>
                  <IconCrop size={12} />
                  {describeRecorte(recorteOn ? recorte : null, wardName, lang)}
                </span>
                <span className="flex items-center gap-1 rounded-full px-1.5 py-0.5">
                  <IconDatabase size={12} />
                  {selected.length ? (selected.length === 1 ? t("1 fonte do estudo") : t("{n} fontes do estudo", { n: selected.length })) : t("fontes curadas")}
                </span>
                {step && <span className="rounded-full px-1.5 py-0.5">· {t(STEP_LABEL[step])}</span>}
              </div>
              {busy ? (
                <button type="button" onClick={() => stop()} aria-label={t("Parar")} title={t("Parar")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border hover:border-muted">
                  <IconStop size={14} />
                </button>
              ) : (
                <button type="submit" disabled={!input.trim()} aria-label={t("Enviar")} title={t("Enviar")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-white disabled:opacity-40">
                  <IconSend size={16} />
                </button>
              )}
            </div>
          </form>
          <div className="mt-1.5 flex items-center justify-end gap-2 px-1 text-[11px] text-muted @xl:justify-between">
            <span className="hidden @xl:inline">{t("Respostas descritivas: associação, nunca causa.")}</span>
            {persona === "simples" || models.length < 2 ? (
              <span title={t("Modelo em uso; os demais entram como reserva automática")}>{t("Modelo: {modelo}", { modelo: model || "-" })}</span>
            ) : (
              <label className="flex items-center gap-1" title={t("Modelo principal; os demais entram como reserva automática")}>
                {t("Modelo:")}
                <select value={model} onChange={(e) => setModel(e.target.value)} className="max-w-52 truncate rounded bg-transparent py-0.5 text-[11px] text-muted hover:text-foreground focus:text-foreground">
                  {models.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      </div>

      <StudyPanel fichas={estudo.fichas} selected={selected} recorte={recorte} wards={wards} wardName={wardName} onNotice={setNotice} reserved={sidebarWidth} />
    </div>
  );
}
