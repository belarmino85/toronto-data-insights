# Proposta: mesa de estudo

**Data:** 12 de dezembro de 2026
**Estado:** concluída; M1 a M4 e a parte de dados da M5 em 2026-12-12; em 2026-12-13 o link assinado da M5 foi substituído, por decisão do usuário, pela exportação do caderno em relatório HTML pronto para PDF
**Protótipo navegável:** artefato "Toronto Data Insights - protótipo do estudo" (557 datasets reais do catálogo, filtros, slots, artefatos, caderno)

## Problema

O catálogo de dados abertos de Toronto tem 557 datasets (consulta de 12/12/2026). Um chat que enxerga
todos ao mesmo tempo erra a fonte, gasta mais tokens e não deixa o usuário montar um estudo. A
exploração também se perde: cada pergunta repete região e período, os resultados ficam espalhados na
conversa e nada pode ser reaberto depois.

## Proposta

O centro da tela passa a ser um **estudo**, e o chat é uma das ferramentas dele. Um estudo tem:

1. **Até 5 fontes.** Os datasets de referência (pontos de endereço, eixos de via, interseções) são eixos
   fixos e não ocupam slot. O modelo e as ferramentas enxergam só as fontes do estudo.
2. **Um recorte comum** (região e período) no topo, aplicado a todas as consultas. Clicar numa área do
   mapa também troca a região.
3. **Um painel lateral em abas:** Mapa (uma camada por fonte), Artefatos e Caderno.
4. **Artefatos:** visões criadas a partir das fontes ou de um resultado do chat. Forma, agrupamento,
   medida e normalização mudam a especificação da consulta e chamam `/api/query`, sem passar pelo
   modelo.
5. **Caderno:** retratos fixados de resultados e artefatos, com fontes, recorte, ressalvas e SQL.
   Exporta em Markdown e CSV. O artefato é a bancada (muda); o caderno é o registro (não muda).

## Seleção de fontes

- **Manual**, no catálogo, ou **sugerida** a partir da pergunta: um cartão propõe até 3 fontes com o
  motivo de cada uma, e o usuário confirma ou edita. É o mesmo ritual de aprovação do Analista.
- A ficha de cada fonte mostra período coberto, frequência de atualização, última atualização,
  registros, órgão, limitações declaradas pela prefeitura e se cruza com as fontes já escolhidas.

### Filtros do catálogo

| Camada | Filtros |
| :--- | :--- |
| Sempre visíveis | busca (entende português), lentes prontas, tem mapa, pronto para cruzar, atualizado há no máximo, tema |
| Mais filtros | frequência de atualização, mínimo de registros, órgão responsável |
| Avançado | incluir documentos e sites, incluir aposentados; perfil medido (percentual com localização, completude, registros por ward e mês) só para os datasets prontos |

Regras: cada opção mostra quantos datasets sobram; filtros ativos aparecem como etiquetas removíveis;
um resultado vazio indica qual filtro remover. "Atualizado recentemente" e "cobre um período recente"
são informações diferentes e aparecem separadas na ficha.

Os metadados vêm da API pública do catálogo, lidos uma vez por dia por uma rotina no GitHub Actions e
gravados num JSON estático (cerca de 250 KB). O navegador filtra localmente. Esse caminho não toca o
banco do chat, cujo travamento não muda.

## Áreas colapsáveis

| Área | Comportamento |
| :--- | :--- |
| Catálogo | Aberto ao montar o estudo; depois vira uma faixa com os slots |
| Mais filtros e Avançado | Fechados; filtros ativos sempre visíveis como etiquetas |
| Ficha do dataset | Painel sob demanda |
| Respostas antigas | Viram uma linha; só a atual fica completa |
| SQL, tratamentos, tabela | Fechados; uma ressalva que muda a leitura fica visível |
| Triagem confirmada | Uma linha |
| Painel lateral | Recolhível; alarga para trabalhar nos artefatos |

Nunca colapsam: o recorte, os slots, a caixa de pergunta e a resposta atual.

## Princípios de interface

Revelação progressiva por perfil (leigo, analista, cientista de dados); estado do estudo na URL;
desfazer em vez de confirmar; tema escuro por padrão com alternância para claro; carregamento que
diz a etapa; WCAG 2.2 AA (foco visível, contraste, tabela alternativa para mapas e gráficos, cor nunca
como único sinal); números em pt-BR com unidade.

## O que não muda

- O banco continua travado (somente leitura, acesso externo desligado). Sem consulta ao catálogo
  externo na hora da pergunta.
- Respostas diretas são descritivas. "Isso passa do acaso?" é a porta para o Analista; nada de
  coeficientes ou linguagem causal fora dele.
- Custo zero: tudo roda no que já existe (Vercel Hobby, Blob, GitHub Actions).

## Fases

| Fase | Entrega | Depende de |
| :--- | :--- | :--- |
| **M1** | Recorte comum (região e período) aplicado às ferramentas e no estado da URL; caderno com fixar e exportar (Markdown, CSV), guardado no navegador; tema escuro padrão com alternância | nada |
| **M2** | Slots de até 5 fontes, eixos fixos fora da conta; ferramentas e prompt restritos à seleção; ficha da fonte; cartão de fontes sugeridas | M1 |
| **M3** | Painel em abas: mapa do estudo com camadas e clique para recortar; artefatos manipuláveis via `/api/query` | M2 |
| **M4** | Catálogo completo com metadados diários, filtros, lentes e fila de pedidos de inclusão | M2 |
| **M5** | Estudo exportável em relatório HTML pronto para PDF (antes: link assinado, descartado); banco em um arquivo por dataset, aberto só para as fontes do estudo | M3, M4 |

### Critérios de saída da M1

- Com "Ward 10" e "2025" escolhidos no topo, uma pergunta sem região nem período devolve resultados
  só do Ward 10 em 2025, e o cartão mostra esse recorte.
- Pedir outra região ou período na pergunta prevalece sobre o recorte.
- Fontes sem localização ignoram a região, e fontes sem data ignoram o período, sem erro.
- Recarregar a página mantém o recorte (URL) e o caderno (navegador).
- O caderno exporta Markdown com tabela, ressalvas e SQL, e CSV por item.
- O app abre no tema escuro; a alternância vale na próxima visita.
