"use client";

import { useState } from "react";

import { MAX_NOME, MAX_SELECOES, problemaNoNome, type Selecao } from "@/lib/study/selecao";

import { IconBookmark, IconEdit, IconTrash } from "../layout/icons";
import { useI18n } from "../i18n";
import { insertIntoPrompt, saveSelecoes, useSelecoes } from "./stores";

const btn = "h-7 rounded-md border border-border px-2 text-xs hover:border-muted disabled:opacity-50";

/** Campo de nome com validação (vazio, longo, aspas, repetido). */
function NomeForm({ inicial, ignorar, rotulo, onOk, onCancel }: { inicial: string; ignorar?: string; rotulo: string; onOk: (nome: string) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const lista = useSelecoes();
  const [nome, setNome] = useState(inicial);
  const [tocado, setTocado] = useState(false);
  const erro = problemaNoNome(nome, lista, ignorar);
  return (
    <form
      className="flex flex-wrap items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        setTocado(true);
        if (!erro) onOk(nome.trim());
      }}
    >
      <input
        autoFocus
        value={nome}
        maxLength={MAX_NOME}
        onChange={(e) => setNome(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
        aria-label={t("Nome da seleção")}
        aria-invalid={tocado && Boolean(erro)}
        className="h-7 min-w-40 flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none focus:border-accent"
      />
      <button type="submit" className="h-7 rounded-md bg-accent px-2.5 text-xs text-white disabled:opacity-50" disabled={Boolean(erro) && tocado}>
        {rotulo}
      </button>
      <button type="button" className="h-7 px-1.5 text-xs text-muted underline hover:text-foreground" onClick={onCancel}>
        {t("Cancelar")}
      </button>
      {tocado && erro && (
        <p role="alert" className="w-full text-[11px] text-[var(--series-8)]">
          {t(erro, { n: MAX_NOME })}
        </p>
      )}
    </form>
  );
}

type StatusProps = {
  /** seleção salva que a grade mostra em modo leitura */
  vendo: Selecao | null;
  /** seleção salva com o mesmo conjunto do filtro atual */
  igual: Selecao | null;
  total: number | null;
  carregando: boolean;
  onSalvar: (nome: string) => void;
  onSairDaSelecao: () => void;
  onEditarAPartir: (s: Selecao) => void;
};

/**
 * Faixa sob a barra da aba Dados: diz se a grade mostra uma seleção salva (somente leitura), um
 * filtro igual a uma seleção salva, ou um filtro temporário, e permite salvá-lo com um nome.
 */
export function SelecaoStatus({ vendo, igual, total, carregando, onSalvar, onSairDaSelecao, onEditarAPartir }: StatusProps) {
  const { t, locale } = useI18n();
  const lista = useSelecoes();
  const [salvando, setSalvando] = useState(false);
  const nf = (x: number) => x.toLocaleString(locale);

  if (vendo) {
    return (
      <div className="space-y-2 border-b border-accent/40 bg-accent/10 px-3 py-2 text-xs">
        <p className="flex items-start gap-1.5">
          <IconBookmark size={14} className="mt-px shrink-0 text-accent" />
          <span className="min-w-0">
            <span className="font-medium">{t("Seleção salva: {nome}", { nome: vendo.nome })}</span>
            <span className="text-muted"> · {t("somente leitura")} · {vendo.criterios}</span>
            {total !== null && total !== vendo.total && <span className="block text-[11px]">{t("A base mudou: eram {antes} registros ao salvar, agora são {agora}.", { antes: nf(vendo.total), agora: nf(total) })}</span>}
          </span>
        </p>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={btn} onClick={() => insertIntoPrompt(`"${vendo.nome}"`)}>
            {t("Citar no prompt")}
          </button>
          <button type="button" className={btn} onClick={() => onEditarAPartir(vendo)}>
            {t("Novo filtro a partir dela")}
          </button>
          <button type="button" className={btn} onClick={onSairDaSelecao}>
            {t("Voltar ao filtro")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-xs">
      {igual ? (
        <span className="flex items-center gap-1.5 text-foreground">
          <IconBookmark size={14} className="text-accent" />
          {t("Igual à seleção salva {nome}", { nome: igual.nome })}
        </span>
      ) : (
        <span className="flex items-center gap-1.5 text-muted">
          <span className="h-2 w-2 rounded-full border border-dashed border-muted" aria-hidden="true" />
          {t("Filtro temporário (não salvo)")}
          {total !== null && !carregando && <span> · {t("{n} registros", { n: nf(total) })}</span>}
        </span>
      )}
      {!igual && !salvando && (
        <button
          type="button"
          className={`${btn} ml-auto border-accent text-foreground`}
          disabled={carregando || total === null || total === 0 || lista.length >= MAX_SELECOES}
          title={lista.length >= MAX_SELECOES ? t("Até {n} seleções: exclua uma para salvar outra.", { n: MAX_SELECOES }) : t("Guarda este conjunto de registros com um nome, para citar no prompt")}
          onClick={() => setSalvando(true)}
        >
          {t("Salvar seleção")}
        </button>
      )}
      {igual && (
        <button type="button" className={`${btn} ml-auto`} onClick={() => insertIntoPrompt(`"${igual.nome}"`)}>
          {t("Citar no prompt")}
        </button>
      )}
      {salvando && (
        <div className="w-full">
          <NomeForm
            inicial={t("Seleção {n}", { n: lista.length + 1 })}
            rotulo={t("Salvar")}
            onOk={(nome) => {
              onSalvar(nome);
              setSalvando(false);
            }}
            onCancel={() => setSalvando(false)}
          />
        </div>
      )}
    </div>
  );
}

/** Seleções salvas de todas as fontes: consultar, citar no prompt, renomear e excluir. */
export function ListaSelecoes({ ativa, onConsultar }: { ativa: string | null; onConsultar: (s: Selecao) => void }) {
  const { t, locale } = useI18n();
  const lista = useSelecoes();
  const [editando, setEditando] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState<string | null>(null);
  if (!lista.length) {
    return (
      <p className="border-b border-border bg-panel/40 px-3 py-3 text-xs text-muted">
        {t("Nenhuma seleção salva. Filtre os registros e use \"Salvar seleção\": o conjunto ganha um nome que você cita no prompt com @.")}
      </p>
    );
  }
  return (
    <ul className="scroll-thin max-h-72 divide-y divide-border overflow-y-auto border-b border-border bg-panel/40">
      {lista.map((s) => (
        <li key={s.id} className={`px-3 py-2 text-xs ${ativa === s.id ? "bg-accent/10" : ""}`}>
          {editando === s.id ? (
            <NomeForm
              inicial={s.nome}
              ignorar={s.id}
              rotulo={t("Renomear")}
              onOk={(nome) => {
                saveSelecoes(lista.map((x) => (x.id === s.id ? { ...x, nome } : x)));
                setEditando(null);
              }}
              onCancel={() => setEditando(null)}
            />
          ) : (
            <div className="flex items-start gap-2">
              <IconBookmark size={14} className="mt-0.5 shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.nome}</p>
                <p className="text-muted">
                  {s.fonte} · {t("{n} registros", { n: s.total.toLocaleString(locale) })} · {s.at}
                </p>
                <p className="truncate text-muted" title={s.criterios}>
                  {s.criterios}
                </p>
                {excluindo === s.id ? (
                  <p className="mt-1 flex items-center gap-2">
                    {t("Excluir \"{nome}\"? Não dá para desfazer.", { nome: s.nome })}
                    <button
                      type="button"
                      className="text-[var(--series-8)] underline"
                      onClick={() => {
                        saveSelecoes(lista.filter((x) => x.id !== s.id));
                        setExcluindo(null);
                      }}
                    >
                      {t("Excluir")}
                    </button>
                    <button type="button" className="text-muted underline" onClick={() => setExcluindo(null)}>
                      {t("Cancelar")}
                    </button>
                  </p>
                ) : (
                  <p className="mt-1 flex flex-wrap gap-1.5">
                    <button type="button" className={btn} onClick={() => onConsultar(s)}>
                      {t("Consultar")}
                    </button>
                    <button type="button" className={btn} onClick={() => insertIntoPrompt(`"${s.nome}"`)}>
                      {t("Citar no prompt")}
                    </button>
                  </p>
                )}
              </div>
              <button type="button" className="flex h-7 w-7 items-center justify-center rounded text-muted hover:text-foreground" aria-label={t("Renomear {nome}", { nome: s.nome })} title={t("Renomear")} onClick={() => setEditando(s.id)}>
                <IconEdit size={14} />
              </button>
              <button type="button" className="flex h-7 w-7 items-center justify-center rounded text-muted hover:text-foreground" aria-label={t("Excluir {nome}", { nome: s.nome })} title={t("Excluir")} onClick={() => setExcluindo(s.id)}>
                <IconTrash size={14} />
              </button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
