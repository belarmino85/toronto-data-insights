"use client";

import { useState } from "react";

import { m } from "@/lib/i18n";
import { LIST_OPS, MAX_CONDS, MAX_DEPTH, NO_VALUE, OPS_BY_KIND, OP_LABEL, countConds, type Cond, type CondOp, type Group, type Kind, type SortKey } from "@/lib/queries/tabela";

import { useI18n } from "../i18n";

export type Coluna = { name: string; kind: Kind; description: string | null };

const KIND_LABEL: Record<Kind, string> = { text: m("texto"), num: m("número"), date: m("data"), bool: m("sim/não"), h3: m("célula H3") };
const input = "h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground";

const isGroup = (x: Cond | Group): x is Group => "items" in x;

/** Condição nova na primeira coluna, com o operador mais comum para o tipo. */
export function novaCondicao(cols: Coluna[], column?: string): Cond {
  const c = cols.find((x) => x.name === column) ?? cols[0];
  return { column: c.name, op: OPS_BY_KIND[c.kind][0] };
}

/** Tira do rascunho o que está incompleto (sem valor), para não mandar condição pela metade. */
export function limpaGrupo(g: Group): Group {
  const items = g.items
    .map((it) => (isGroup(it) ? limpaGrupo(it) : it))
    .filter((it) => {
      if (isGroup(it)) return it.items.length > 0;
      if (NO_VALUE.includes(it.op)) return true;
      if (LIST_OPS.includes(it.op)) return Boolean(it.values?.length);
      if (it.value === undefined || String(it.value).trim() === "") return false;
      return it.op !== "between" || (it.value2 !== undefined && String(it.value2).trim() !== "");
    });
  return { join: g.join, items };
}

type EditorProps = {
  group: Group;
  cols: Coluna[];
  depth: number;
  total: number;
  onChange: (g: Group) => void;
  onRemove?: () => void;
};

function CondEditor({ c, cols, onChange, onRemove }: { c: Cond; cols: Coluna[]; onChange: (c: Cond) => void; onRemove: () => void }) {
  const { t } = useI18n();
  const col = cols.find((x) => x.name === c.column) ?? cols[0];
  const ops = OPS_BY_KIND[col.kind];
  const placeholder = col.kind === "date" ? t("AAAA, AAAA-MM ou AAAA-MM-DD") : col.kind === "num" ? t("número") : t("valor");
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        aria-label={t("Coluna")}
        className={`${input} max-w-44`}
        value={c.column}
        onChange={(e) => {
          const next = cols.find((x) => x.name === e.target.value)!;
          onChange({ column: next.name, op: OPS_BY_KIND[next.kind].includes(c.op) ? c.op : OPS_BY_KIND[next.kind][0] });
        }}
      >
        {cols.map((x) => (
          <option key={x.name} value={x.name}>
            {x.name} ({t(KIND_LABEL[x.kind])})
          </option>
        ))}
      </select>
      <select aria-label={t("Operador")} className={input} value={c.op} onChange={(e) => onChange({ column: c.column, op: e.target.value as CondOp })}>
        {ops.map((o) => (
          <option key={o} value={o}>
            {t(OP_LABEL[o])}
          </option>
        ))}
      </select>
      {col.kind === "bool" && c.op === "eq" ? (
        <select aria-label={t("Valor")} className={input} value={String(c.value ?? "")} onChange={(e) => onChange({ ...c, value: e.target.value })}>
          <option value="">{t("escolha")}</option>
          <option value="true">{t("sim")}</option>
          <option value="false">{t("não")}</option>
        </select>
      ) : LIST_OPS.includes(c.op) ? (
        <input
          aria-label={t("Valores separados por ponto e vírgula")}
          className={`${input} w-56`}
          placeholder={t("valores separados por ;")}
          defaultValue={(c.values ?? []).join("; ")}
          onChange={(e) =>
            onChange({
              ...c,
              values: e.target.value
                .split(";")
                .map((v) => v.trim())
                .filter(Boolean)
                .slice(0, 100),
            })
          }
        />
      ) : NO_VALUE.includes(c.op) ? null : (
        <>
          <input aria-label={t("Valor")} className={`${input} w-36`} placeholder={placeholder} maxLength={200} value={String(c.value ?? "")} onChange={(e) => onChange({ ...c, value: e.target.value })} />
          {c.op === "between" && (
            <>
              <span className="text-xs text-muted">{t("e")}</span>
              <input aria-label={t("Segundo valor")} className={`${input} w-36`} placeholder={placeholder} maxLength={200} value={String(c.value2 ?? "")} onChange={(e) => onChange({ ...c, value2: e.target.value })} />
            </>
          )}
        </>
      )}
      <button type="button" aria-label={t("Remover condição")} title={t("Remover condição")} className="h-7 w-7 rounded text-muted hover:text-foreground" onClick={onRemove}>
        ×
      </button>
    </div>
  );
}

function GroupEditor({ group, cols, depth, total, onChange, onRemove }: EditorProps) {
  const { t } = useI18n();
  const set = (i: number, it: Cond | Group) => onChange({ ...group, items: group.items.map((x, j) => (j === i ? it : x)) });
  const del = (i: number) => onChange({ ...group, items: group.items.filter((_, j) => j !== i) });
  const full = total >= MAX_CONDS;
  return (
    <div className={depth > 1 ? "space-y-2 rounded-md border border-border border-l-2 border-l-accent/60 p-2" : "space-y-2"}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>{depth === 1 ? t("Mostrar registros que atendem a") : t("Grupo: atende a")}</span>
        <div role="radiogroup" aria-label={t("Combinação das condições")} className="flex overflow-hidden rounded-md border border-border">
          {(["and", "or"] as const).map((j) => (
            <button
              key={j}
              type="button"
              role="radio"
              aria-checked={group.join === j}
              onClick={() => onChange({ ...group, join: j })}
              className={`h-6 px-2 ${group.join === j ? "bg-accent text-white" : "hover:text-foreground"}`}
            >
              {j === "and" ? t("todas (E)") : t("qualquer uma (OU)")}
            </button>
          ))}
        </div>
        <span>{t("das condições")}</span>
        {onRemove && (
          <button type="button" className="ml-auto text-muted hover:text-foreground" onClick={onRemove}>
            {t("remover grupo")}
          </button>
        )}
      </div>
      {group.items.map((it, i) =>
        isGroup(it) ? (
          <GroupEditor key={i} group={it} cols={cols} depth={depth + 1} total={total} onChange={(g) => set(i, g)} onRemove={() => del(i)} />
        ) : (
          <CondEditor key={i} c={it} cols={cols} onChange={(c) => set(i, c)} onRemove={() => del(i)} />
        ),
      )}
      <div className="flex gap-2">
        <button type="button" disabled={full} className="h-7 rounded-md border border-border px-2 text-xs hover:border-muted disabled:opacity-50" onClick={() => onChange({ ...group, items: [...group.items, novaCondicao(cols)] })}>
          + {t("condição")}
        </button>
        {depth < MAX_DEPTH && (
          <button
            type="button"
            disabled={full}
            className="h-7 rounded-md border border-border px-2 text-xs hover:border-muted disabled:opacity-50"
            onClick={() => onChange({ ...group, items: [...group.items, { join: group.join === "and" ? "or" : "and", items: [novaCondicao(cols)] }] })}
          >
            + {t("grupo")}
          </button>
        )}
      </div>
    </div>
  );
}

const MAX_PEDIDO = 500;

type Resposta = { where?: Group; sort?: SortKey[]; ignored: string[]; note?: string };

/**
 * Assistente: o usuário descreve o filtro em palavras e o modelo preenche o rascunho
 * (POST /api/tabela/assistente). Nada é aplicado sem o usuário revisar e clicar em "Aplicar filtro".
 */
function AssistenteFiltro({ dataset, onResult }: { dataset: string; onResult: (r: Resposta) => void }) {
  const { t, lang } = useI18n();
  const [pedido, setPedido] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; note?: string; ignored: string[] } | null>(null);
  const enviar = async () => {
    const texto = pedido.trim();
    if (texto.length < 3 || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/tabela/assistente", {
        method: "POST",
        headers: { "content-type": "application/json", "x-lang": lang },
        body: JSON.stringify({ dataset, pedido: texto }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) {
        setMsg({ ok: false, note: j.error ?? t("O assistente não respondeu agora. Tente de novo."), ignored: [] });
        return;
      }
      const res = j as Resposta;
      if (res.where || res.sort) onResult(res);
      setMsg({ ok: Boolean(res.where || res.sort), note: res.note, ignored: res.ignored ?? [] });
    } catch {
      setMsg({ ok: false, note: t("O assistente não respondeu agora. Tente de novo."), ignored: [] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1.5">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void enviar();
        }}
      >
        <label htmlFor="filtro-assistente" className="text-xs text-muted">
          {t("Descreva o filtro")}
        </label>
        <input
          id="filtro-assistente"
          className={`${input} min-w-0 flex-1 basis-64`}
          maxLength={MAX_PEDIDO}
          value={pedido}
          placeholder={t("ex.: alvarás de demolição de 2025 com valor acima de 1 milhão, os maiores primeiro")}
          onChange={(e) => setPedido(e.target.value)}
        />
        <button type="submit" disabled={busy || pedido.trim().length < 3} className="h-7 rounded-md border border-accent px-2 text-xs text-accent hover:bg-accent/10 disabled:opacity-50">
          {busy ? t("Montando...") : t("Montar filtro")}
        </button>
      </form>
      {msg && (
        <div role="status" className="space-y-0.5 text-[11px]">
          {msg.ok && <p className="text-muted">{t("O assistente preencheu as condições abaixo. Revise antes de aplicar.")}</p>}
          {msg.note && <p className={msg.ok ? "text-muted" : "text-foreground"}>{msg.note}</p>}
          {msg.ignored.length > 0 && (
            <details className="text-muted">
              <summary className="cursor-pointer">{t("{n} sugestão(ões) descartada(s) na validação", { n: msg.ignored.length })}</summary>
              <ul className="ml-4 list-disc">
                {msg.ignored.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

type Props = {
  dataset: string;
  draft: Group;
  cols: Coluna[];
  onChange: (g: Group) => void;
  onApply: () => void;
  onClear: () => void;
  dirty: boolean;
  /** ordenação sugerida pelo assistente, aplicada junto com o filtro */
  sortSugerida?: SortKey[] | null;
  onSort?: (s: SortKey[] | null) => void;
};

/** Filtro avançado: condições por coluna, combinadas em grupos E/OU, aplicadas de uma vez. */
export function FiltroAvancado({ dataset, draft, cols, onChange, onApply, onClear, dirty, sortSugerida, onSort }: Props) {
  const { t } = useI18n();
  const total = countConds(draft);
  return (
    <div className="space-y-3 border-b border-border bg-panel/40 px-3 py-3">
    <AssistenteFiltro
      dataset={dataset}
      onResult={(r) => {
        if (r.where) onChange(r.where);
        onSort?.(r.sort ?? null);
      }}
    />
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onApply();
      }}
    >
      <GroupEditor group={draft} cols={cols} depth={1} total={total} onChange={onChange} />
      {sortSugerida && sortSugerida.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
          {t("Ordenação sugerida:")} {sortSugerida.map((s) => `${s.column} ${s.desc ? "↓" : "↑"}`).join(", ")}
          <button type="button" className="text-muted underline hover:text-foreground" onClick={() => onSort?.(null)}>
            {t("descartar")}
          </button>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!dirty} className="h-7 rounded-md bg-accent px-3 text-xs font-medium text-white disabled:opacity-50">
          {t("Aplicar filtro")}
        </button>
        <button type="button" className="h-7 rounded-md px-2 text-xs text-muted hover:text-foreground" onClick={onClear}>
          {t("Limpar")}
        </button>
        <span className="text-[11px] text-muted">
          {total}/{MAX_CONDS} {t("condições. Texto ignora maiúsculas; datas aceitam ano, mês ou dia.")}
        </span>
      </div>
    </form>
    </div>
  );
}
