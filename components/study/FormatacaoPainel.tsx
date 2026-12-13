"use client";

import { useState } from "react";

import type { T } from "@/lib/i18n";
import type { Kind } from "@/lib/queries/tabela";
import { COR_LABEL, CORES, DESTAQUE_LABEL, MAX_REGRAS, TIPO_LABEL, opsPara, tiposPara, type Cor, type DestaqueOp, type Regra, type Tipo } from "@/lib/study/formatacao";

import { useI18n } from "../i18n";

const input = "h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground";
const COR_SWATCH: Record<Cor, string> = { atencao: "bg-amber-500/60", negativo: "bg-red-600/60", positivo: "bg-green-600/60", neutro: "bg-blue-600/60" };

type Props = { regras: Regra[]; cols: { name: string; kind: Kind }[]; onChange: (r: Regra[]) => void };

function resumo(r: Regra, t: T, locale: string): string {
  if (r.tipo === "destaque") {
    const v = r.op === "empty" || r.op === "not_empty" ? "" : ` ${r.value ?? ""}${r.op === "between" ? ` ${t("e")} ${r.value2 ?? ""}` : ""}`;
    return t("destacar em {cor} quando {condicao}", { cor: t(COR_LABEL[r.cor ?? "atencao"]).toLowerCase(), condicao: `${t(DESTAQUE_LABEL[r.op!])}${v}` });
  }
  if (r.tipo === "divergente") return t("acima e abaixo de {centro}", { centro: r.centro === "media" ? t("a média") : typeof r.centro === "number" ? r.centro.toLocaleString(locale) : t("a mediana") });
  return t(TIPO_LABEL[r.tipo]).toLowerCase();
}

/** Regras de formatação condicional da vista: escala, barra, divergente e destaque por regra. */
export function FormatacaoPainel({ regras, cols, onChange }: Props) {
  const { t, locale } = useI18n();
  const [column, setColumn] = useState(cols.find((c) => c.kind === "num")?.name ?? cols[0]?.name ?? "");
  const kind = cols.find((c) => c.name === column)?.kind ?? "text";
  const tipos = tiposPara(kind);
  const [tipo, setTipo] = useState<Tipo>(tipos[0]);
  const tp = tipos.includes(tipo) ? tipo : tipos[0];
  const ops = opsPara(kind);
  const [op, setOp] = useState<DestaqueOp>("gt");
  const o = ops.includes(op) ? op : ops[0];
  const [value, setValue] = useState("");
  const [value2, setValue2] = useState("");
  const [cor, setCor] = useState<Cor>("atencao");
  const [centro, setCentro] = useState<"mediana" | "media" | "valor">("mediana");

  const precisaValor = tp === "destaque" && o !== "empty" && o !== "not_empty";
  const pronto = column && (!precisaValor || (value.trim() && (o !== "between" || value2.trim()))) && (tp !== "divergente" || centro !== "valor" || Number.isFinite(Number(value.replace(",", "."))));

  const add = () => {
    const r: Regra = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, column, tipo: tp };
    if (tp === "destaque") Object.assign(r, { op: o, cor, ...(precisaValor ? { value: value.trim() } : {}), ...(o === "between" ? { value2: value2.trim() } : {}) });
    if (tp === "divergente") r.centro = centro === "valor" ? Number(value.replace(",", ".")) : centro;
    onChange([...regras, r].slice(0, MAX_REGRAS));
    setValue("");
    setValue2("");
  };

  return (
    <div className="space-y-3 border-b border-border bg-panel/40 px-3 py-3 text-xs">
      {regras.length > 0 && (
        <ul className="space-y-1">
          {regras.map((r) => (
            <li key={r.id} className="flex items-center gap-2">
              {r.tipo === "destaque" && <span aria-hidden="true" className={`h-3 w-3 rounded-sm ${COR_SWATCH[r.cor ?? "atencao"]}`} />}
              <span className="font-mono">{r.column}</span>
              <span className="text-muted">{resumo(r, t, locale)}</span>
              <button type="button" className="ml-auto text-muted hover:text-foreground" onClick={() => onChange(regras.filter((x) => x.id !== r.id))}>
                {t("remover")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label={t("Coluna")} className={`${input} max-w-44`} value={column} onChange={(e) => setColumn(e.target.value)}>
          {cols.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
        <select aria-label={t("Tipo de formatação")} className={input} value={tp} onChange={(e) => setTipo(e.target.value as Tipo)}>
          {tipos.map((x) => (
            <option key={x} value={x}>
              {t(TIPO_LABEL[x])}
            </option>
          ))}
        </select>
        {tp === "divergente" && (
          <>
            <select aria-label={t("Centro")} className={input} value={centro} onChange={(e) => setCentro(e.target.value as typeof centro)}>
              <option value="mediana">{t("centro na mediana")}</option>
              <option value="media">{t("centro na média")}</option>
              <option value="valor">{t("centro num valor")}</option>
            </select>
            {centro === "valor" && <input aria-label={t("Valor do centro")} className={`${input} w-24`} value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("número")} />}
          </>
        )}
        {tp === "destaque" && (
          <>
            <select aria-label={t("Condição")} className={input} value={o} onChange={(e) => setOp(e.target.value as DestaqueOp)}>
              {ops.map((x) => (
                <option key={x} value={x}>
                  {t(DESTAQUE_LABEL[x])}
                </option>
              ))}
            </select>
            {precisaValor && <input aria-label={t("Valor")} className={`${input} w-28`} value={value} maxLength={200} onChange={(e) => setValue(e.target.value)} placeholder={t("valor")} />}
            {o === "between" && <input aria-label={t("Segundo valor")} className={`${input} w-28`} value={value2} maxLength={200} onChange={(e) => setValue2(e.target.value)} placeholder={t("e")} />}
            <select aria-label={t("Cor")} className={input} value={cor} onChange={(e) => setCor(e.target.value as Cor)}>
              {CORES.map((c) => (
                <option key={c} value={c}>
                  {t(COR_LABEL[c])}
                </option>
              ))}
            </select>
          </>
        )}
        <button type="button" disabled={!pronto || regras.length >= MAX_REGRAS} className="h-7 rounded-md bg-accent px-3 font-medium text-white disabled:opacity-50" onClick={add}>
          {t("Adicionar regra")}
        </button>
      </div>
      <p className="text-[11px] text-muted">
        {t("Escala, barra e divergente usam o mínimo e o máximo da coluna inteira sob o filtro atual, não só da página. O valor continua escrito na célula; passe o mouse para ver qual regra pintou.")}
      </p>
    </div>
  );
}
