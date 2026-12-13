/**
 * Critérios de forma de apresentação (PRD seção 8.6). O modelo propõe um componente; estas
 * regras escolhem o componente pela forma dos dados e registram cada correção feita.
 */

import { m, translator, type Lang } from "../i18n/index.ts";

export const SHAPES = [
  "summary",
  "ranking",
  "trend",
  "composition",
  "two_measures",
  "matrix",
  "spatial",
  "events",
  "lag",
  "effect",
  "detail",
] as const;
export type Shape = (typeof SHAPES)[number];

export const COMPONENTS = [
  "kpi",
  "bar_horizontal",
  "line",
  "stacked_bar",
  "pie",
  "scatter",
  "heatmap",
  "choropleth",
  "point_map",
  "lag_line",
  "effect_chart",
  "table",
] as const;
export type Component = (typeof COMPONENTS)[number];

export const COMPONENT_LABEL: Record<Component, string> = {
  kpi: m("Indicador (KPI)"),
  bar_horizontal: m("Barras horizontais"),
  line: m("Linha no tempo"),
  stacked_bar: m("Barras empilhadas"),
  pie: m("Pizza"),
  scatter: m("Dispersão"),
  heatmap: m("Mapa de calor"),
  choropleth: m("Mapa coroplético (H3 ou ward)"),
  point_map: m("Mapa de pontos ou trechos"),
  lag_line: m("Linha por defasagem (meses relativos ao evento)"),
  effect_chart: m("Gráfico de efeito (observado contra esperado ao acaso)"),
  table: m("Tabela"),
};

export type PresentationProposal = {
  shape: Shape;
  proposed?: Component;
  /** números-resumo, categorias ou linhas */
  items?: number;
  /** partes de uma composição */
  parts?: number;
  sums_to_100?: boolean;
  normalized?: boolean;
  /** eventos pontuais a desenhar */
  points?: number;
};

export type PresentationDecision = {
  component: Component;
  label: string;
  rules: string[];
  corrections: string[];
};

const ALWAYS = [
  m("Tabela alternativa com os mesmos dados (acessibilidade)."),
  m("Título que diz o que o gráfico mostra, fonte dos dados e data de atualização."),
];

export function choosePresentation(p: PresentationProposal, lang: Lang = "pt"): PresentationDecision {
  const t = translator(lang);
  const rules: string[] = [];
  const corrections: string[] = [];
  let component: Component;

  switch (p.shape) {
    case "summary":
      if ((p.items ?? 1) <= 4) {
        component = "kpi";
        rules.push(t("Sempre com comparação: período anterior ou média."));
      } else {
        component = "bar_horizontal";
        corrections.push(t("{n} números-resumo não cabem num indicador: barras horizontais.", { n: p.items ?? 0 }));
      }
      break;
    case "ranking":
      component = "bar_horizontal";
      rules.push(t("Máximo de 15 itens; o resto agrupado em \"outros\"."));
      if ((p.items ?? 0) > 15) corrections.push(t("{n} itens: mostrar os 15 primeiros e agrupar o resto em \"outros\".", { n: p.items ?? 0 }));
      break;
    case "trend":
      component = "line";
      rules.push(t("Marcar o mês parcial atual; média móvel opcional."));
      break;
    case "composition": {
      const parts = p.parts ?? 0;
      if (p.proposed === "pie" && parts > 0 && parts <= 4 && p.sums_to_100) {
        component = "pie";
      } else {
        component = "stacked_bar";
        if (p.proposed === "pie") corrections.push(t("Pizza só com até 4 partes que somam 100%: barras empilhadas."));
      }
      if (parts > 6) corrections.push(t("{n} partes: manter as 5 maiores e agrupar o resto em \"outros\".", { n: parts }));
      break;
    }
    case "two_measures":
      component = "scatter";
      rules.push(t("Eixos com as medidas normalizadas; tamanho do ponto = volume."));
      if (p.normalized === false) corrections.push(t("Medidas brutas entre unidades de tamanhos diferentes: normalizar os eixos."));
      break;
    case "matrix":
      component = "heatmap";
      rules.push(t("Escala sequencial de um só tom; valores visíveis ao passar o mouse."));
      break;
    case "spatial":
      component = "choropleth";
      rules.push(t("Sempre normalizado (por km² ou km de via); nunca contagem bruta em áreas de tamanhos diferentes."));
      if (!p.normalized) corrections.push(t("Mapa com contagem bruta: normalizar por km² ou km de via."));
      break;
    case "events":
      component = "point_map";
      if ((p.points ?? 0) > 5000) {
        rules.push(t("Agrupar pontos acima de 5.000."));
        corrections.push(t("{n} pontos: agrupar.", { n: p.points ?? 0 }));
      }
      break;
    case "lag":
      component = "lag_line";
      rules.push(t("Eixo de meses relativos ao evento; faixa de incerteza quando houver."));
      break;
    case "effect":
      component = "effect_chart";
      rules.push(t("Intervalo e nível de confiança visíveis."));
      break;
    case "detail":
      component = "table";
      rules.push(t("Tabela paginada e exportável."));
      break;
  }

  if (p.proposed && p.proposed !== component && !corrections.some((c) => c.includes(t(COMPONENT_LABEL[component]).toLowerCase()))) {
    corrections.unshift(t("Proposto: {proposto}. Pelas regras: {regra}.", { proposto: t(COMPONENT_LABEL[p.proposed]), regra: t(COMPONENT_LABEL[component]) }));
  }
  return { component, label: t(COMPONENT_LABEL[component]), rules: [...rules, ...ALWAYS.map((x) => t(x))], corrections };
}
