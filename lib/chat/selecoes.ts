import "server-only";

import { getCatalogFor } from "../catalog.ts";
import type { Lang } from "../i18n/index.ts";
import { descreveFiltro, parseTableSpec, TableError } from "../queries/tabela.ts";
import { parseSelecoesEnviadas } from "../study/selecao.ts";
import type { SelecaoPronta } from "../tools/cross_selections.ts";

/**
 * Seleções salvas citadas na pergunta: cada filtro é revalidado contra o catálogo (as mesmas regras
 * da aba Dados) e as fontes da camada Study são carregadas. Uma seleção inválida não derruba a
 * pergunta: vai para `recusadas`, com o motivo, e o modelo é avisado.
 */
export async function prepararSelecoes(raw: unknown, lang: Lang): Promise<{ prontas: SelecaoPronta[]; recusadas: { nome: string; motivo: string }[] }> {
  const enviadas = parseSelecoesEnviadas(raw);
  if (!enviadas.length) return { prontas: [], recusadas: [] };
  const catalog = await getCatalogFor([...new Set(enviadas.map((s) => s.spec.dataset))], lang);
  const prontas: SelecaoPronta[] = [];
  const recusadas: { nome: string; motivo: string }[] = [];
  for (const s of enviadas) {
    const ds = catalog.datasets.find((d) => d.name === s.spec.dataset);
    if (!ds) {
      recusadas.push({ nome: s.nome, motivo: `fonte ${s.spec.dataset} não existe mais no catálogo` });
      continue;
    }
    try {
      const spec = parseTableSpec({ dataset: ds.name, where: s.spec.where, ward: s.spec.ward, from: s.spec.from, to: s.spec.to }, ds);
      const partes = [ds.title];
      if (spec.where?.items.length) partes.push(descreveFiltro(spec.where, lang));
      if (spec.ward) partes.push(`ward ${spec.ward}`);
      if (spec.from || spec.to) partes.push(`${spec.from ?? "início"} a ${spec.to ?? "hoje"}`);
      prontas.push({ nome: s.nome, spec, ds, total: s.total, dataVersion: s.dataVersion, criterios: partes.join("; ") });
    } catch (e) {
      recusadas.push({ nome: s.nome, motivo: e instanceof TableError ? e.in(lang) : "filtro inválido" });
    }
  }
  return { prontas, recusadas };
}

/** Bloco do prompt com as seleções citadas: o que cada uma é e como cruzá-las. */
export function selecoesInstruction(prontas: SelecaoPronta[], recusadas: { nome: string; motivo: string }[]): string {
  if (!prontas.length && !recusadas.length) return "";
  const lines = ["", "", "## Seleções salvas citadas nesta pergunta", ""];
  for (const s of prontas) {
    lines.push(`- "${s.nome}": ${s.criterios}. ${s.total.toLocaleString("pt-BR")} registros quando foi salva.`);
  }
  for (const r of recusadas) lines.push(`- "${r.nome}": não pode ser usada (${r.motivo}). Diga isso ao usuário.`);
  if (prontas.length) {
    lines.push(
      "",
      "Cada seleção é exatamente o conjunto de registros do filtro salvo, com a região e o período dela: o recorte do topo não se aplica. " +
        "Use `cross_selections` com os nomes citados. Fontes diferentes não têm registro em comum: \"constam nos dois\" quer dizer " +
        "a mesma chave de eixo (ward para região, h3 para lugar, month para tempo, centreline para trecho de via) com registros nas duas. " +
        "Escolha o eixo pela pergunta (região: ward) e diga na resposta qual usou.",
    );
  }
  return lines.join("\n");
}

export const PERFIS = ["simples", "analista", "cientista"] as const;
export type Perfil = (typeof PERFIS)[number];

export function parsePerfil(raw: unknown): Perfil {
  return (PERFIS as readonly unknown[]).includes(raw) ? (raw as Perfil) : "analista";
}

/** O modo de operação muda o detalhe da resposta, nunca as regras: triagem, plano e aprovação valem em todos. */
export function perfilInstruction(p: Perfil): string {
  if (p === "simples") {
    return "\n\n## Modo de operação: Simples\n\nResponda em até 3 frases, sem jargão estatístico e sem citar nomes de colunas ou SQL. Um número principal, a fonte e o período. As regras de triagem, plano e aprovação continuam valendo.";
  }
  if (p === "cientista") {
    return "\n\n## Modo de operação: Cientista\n\nDepois da conclusão, descreva o método: fontes e filtros, eixo de cruzamento, tratamentos (normalização, deduplicação), cobertura e limitações, e o que mudaria a conclusão. Pode citar colunas.";
  }
  return "";
}
