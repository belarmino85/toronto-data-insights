**Português** | [English](Roadmap_Toronto-Generative-UI.en.md) | [Français](Roadmap_Toronto-Generative-UI.fr.md)

# Roadmap — Toronto Generative UI

**Produto:** Plataforma de cruzamento de fontes múltiplas sobre dados abertos de Toronto, com IA analista
**Repositório:** `belarmino85/toronto-data-insights`
**Duração total:** 10 semanas (part-time, ~6–10 h/semana)
**Versão:** 3.0 — alinhado ao PRD v3.0
**Data:** 11 de dezembro de 2026

---

## O que mudou em relação à v2.0

- **Duração de 8 para 10 semanas.** O núcleo de eixos comuns, o módulo Analista e o feed de descobertas são trabalho novo; comprimir em 8 semanas sacrificaria o rigor, que é o diferencial do projeto.
- **Ordem invertida: dados antes do chat.** Eventos, sinais e catálogo (Fase 2) são a base de tudo; o chat (Fase 3) já nasce lendo o catálogo.
- **O Analista ganha três fases próprias:** triagem e plano (Fase 4), prévia e ferramentas analíticas (Fase 5), revisão crítica e rigor estatístico (Fase 6).
- **Prova de extensibilidade explícita** (Fase 7): um 6º dataset entra só com manifesto.
- O conjunto de avaliação passa a incluir **perguntas ruins** com veredito esperado desde a Fase 4.

---

## Visão Geral das Fases

| Fase | Semana | Foco | Entregável principal |
| :--- | :--- | :--- | :--- |
| **Fase 1** | 1 | Fundação + prova de conceito do banco + formato do manifesto | ADR-001 decidido; esquema do manifesto; esqueleto na Vercel |
| **Fase 2** | 2 | Núcleo de dados | Manifestos dos 5 datasets; `events`, `signals`, `normalizers`; workflow de ingestão |
| **Fase 3** | 3 | Chat e caminho rápido | Ferramentas de consulta com componentes; `describe_catalog`; drill-down |
| **Fase 4** | 4 | Analista: triagem e plano | Vereditos; cartão de plano; critérios de apresentação; primeira avaliação |
| **Fase 5** | 5 | Analista: prévia e ferramentas analíticas | Prévia em amostra; aprovação; `co_occurrence`, `lead_lag`, `correlate`, `anomalies` |
| **Fase 6** | 6 | Analista: revisão crítica e rigor | Checklist de revisão; permutação; Benjamini-Hochberg; níveis de confiança |
| **Fase 7** | 7 | Descobertas, território e extensibilidade | Feed de descobertas; ficha do território; módulo Dig-Once; 6º dataset só por manifesto |
| **Fase 8** | 8 | Qualidade da IA, segurança e desempenho | `eval` ≥ 90%; `qa`; guardrails testados; metas de latência |
| **Fase 9** | 9 | Automação ponta a ponta e documentação | Disparo pelo lakehouse; 7 dias sem falha; README, ADRs, guia "como adicionar um dataset" |
| **Fase 10** | 10 | Demo e lançamento público | Vídeo de demonstração; repositório público |

---

## Detalhamento por Semana

### Fase 1 — Semana 1: Fundação, Banco e Formato do Manifesto

**Objetivo:** Decidir o banco com números reais e definir o contrato que todo dataset vai seguir.

**Tarefas:**
- Estrutura do repositório: `app/`, `components/tools/`, `lib/tools/`, `lib/analyst/`, `lib/queries/`, `catalog/datasets/`, `catalog/maps/`, `db/`, `ingestion/`, `eval/`, `docs/adr/`, `tests/`
- `AGENTS.md`/`CLAUDE.md` com objetivo, comandos e regras ("o banco impõe os limites"; "nenhum estudo sem triagem e prévia")
- Next.js + TypeScript + Tailwind + AI SDK (shadcn/ui e assistant-ui avaliados e dispensados); `.env.example` validado na inicialização
- **Esquema do manifesto** (`catalog/schema.json`) com validação: `space.strategy`, `time`, `dimensions`, `metrics`, `drop_columns`, `coverage_notes`
- **Prova de conceito do ADR-001:** gerar arquivo DuckDB com as tabelas de origem + extensões `spatial` e `h3`; medir tamanho do pacote e cold start numa rota da Vercel; se falhar nos limites, medir MotherDuck Lite
- `docs/adr/001-banco-analitico.md` com as medições

**Critério de saída:** ADR-001 commitado; manifesto de exemplo validando contra o esquema; rota de saúde na Vercel respondendo.

---

### Fase 2 — Semana 2: Núcleo de Dados

**Objetivo:** Todos os datasets ligados aos eixos comuns, gerados automaticamente a partir dos manifestos.

**Tarefas:**
- Manifestos dos 5 datasets (com `drop_columns` para os contatos de `road_resurfacing`)
- Limpeza específica em SQL: revisão mais recente dos alvarás; custo declarado numérico; datas válidas de cortes; `client_group`; `condition_class`
- Gerador genérico a partir do manifesto:
  - `events` (H3 res. 9, ward, `centreline_id`, `t_start`, `t_end`)
  - `signals` (célula × mês × dataset × métrica × dimensão)
  - `catalog_datasets` com cobertura espacial e temporal medida
  - comentários do schema em português
- `normalizers`: área, km de via (de `toronto_centreline`) e pontos de endereço por célula e ward
- Testes de dados derivados do manifesto (contrato de colunas, cobertura mínima, sinais não vazios)
- Workflow `.github/workflows/ingest.yml`: `repository_dispatch` + cron `23 14 * * *` + manual; pula quando o `status.json` não mudou; issue em caso de falha

**Critério de saída:** Execução manual gera o núcleo completo e passa nos testes; cobertura medida bate com a do PRD (≥ 94% alvarás, ≥ 99% cortes). Medido em 11/12/2026: alvarás 91,0% (os 94% eram sobre linhas brutas, com revisões; a diferença está documentada no manifesto) e cortes 99,35%.

---

### Fase 3 — Semana 3: Chat e Caminho Rápido

**Objetivo:** Consultas diretas respondidas com componentes, sobre o núcleo.

**Tarefas:**
- `/api/chat` com `streamText`, modelos `:free` com fallback e seletor de modelo; prompt de sistema em `prompts/v1/`
- `describe_catalog`: lê `catalog_datasets` e comentários (fontes, eixos, métricas, ressalvas)
- Ferramentas com schema zod, enums gerados a partir do catálogo, consulta pronta e componente de mesmo nome: `rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`, `run_query` (plano B), `suggest_next_steps`
- `/api/drilldown` sem LLM
- Sessão DuckDB travada (somente leitura, sem acesso externo, limites)

**Critério de saída:** Perguntas de consulta direta do conjunto de avaliação respondem com o componente correto. Medido em 12/12/2026 em produção (`eval/direct_questions.yml`, `node scripts/eval-chat.mjs`): 12/12 com a ferramenta e o dataset esperados, sem erro de ferramenta nem linguagem causal; tempo total por pergunta com mediana de 11,6 s e p90 de 16,3 s (modelo gratuito, várias chamadas de ferramenta por resposta). A OpenRouter aceita no máximo 3 modelos no fallback nativo: os modelos 001 a 003 vão nele e o app tenta o 004 se o grupo falhar antes do streaming. Pendente para a Fase 4: os modelos ainda narram antes de chamar ferramentas apesar do prompt.

---

### Fase 4 — Semana 4: Analista — Triagem e Plano

**Objetivo:** A IA avalia criticamente a pergunta antes de qualquer trabalho pesado.

**Tarefas:**
- `lib/analyst/triage.ts`: checklist do PRD (seção 8.2) com **regras determinísticas a partir do catálogo** (dados existem, sobreposição espacial e temporal, granularidade, cobertura, amostra mínima estimada) + classificação do tipo de pergunta e do mecanismo plausível pela LLM
- Componentes `triage_verdict` (responder direto, reformular com botões de alternativas, inviável com o que falta) e `analysis_plan`
- `lib/analyst/presentation.ts`: regras de forma de apresentação (PRD seção 8.6) validando e corrigindo a proposta do modelo
- `eval/questions.yml` com pelo menos 30 perguntas (metade ruins ou inviáveis, metade legítimas) e veredito esperado
- `npm run eval` medindo vereditos de triagem e escolha de ferramenta

**Critério de saída:** Triagem ≥ 80% correta nos dois grupos (meta final de 90% na Fase 8); plano exibido para toda pergunta classificada como estudo. Medido em 12/12/2026 em produção (`npm run eval`, 32 perguntas, modelo gratuito): 32/32 na rodada final (legítimas 15/15, ruins 17/17), plano exibido nas 6 perguntas de estudo, nenhum texto causal; mediana de 19 s por pergunta. Foram quatro rodadas: 22, 19, 25 e 29 acertos antes das correções das regras (detalhe nos commits). O que mudou no desenho durante a fase:
- a triagem é o primeiro passo de toda pergunta, imposto pelo servidor (`prepareStep`), e o plano é obrigatório após um veredito "estudo";
- o modelo só classifica; os faltantes são separados em fontes e colunas, e o que faltaria para provar causa ou culpa não conta;
- num estudo, coluna ausente vira aviso; fonte ausente é inviável; julgamento de empresas prevalece e vira reformular;
- nome de campo inventado volta como erro com os nomes válidos, para o modelo corrigir;
- a ingestão mede a cobertura de cada dimensão e do novo campo `attributes` dos manifestos (construtora: 5,4% dos alvarás).
Uma rodada de 32 perguntas gasta a janela do limite por IP (30 em 10 minutos): a avaliação das perguntas diretas precisa esperar a janela. As 12 perguntas diretas da Fase 3 continuam 12/12, mas a triagem obrigatória custa um passo a mais: a mediana subiu de 11,6 s para cerca de 18 s. Candidato para a Fase 8: triagem só por regras (sem chamada ao modelo) quando a pergunta não tem nenhum sinal de estudo.

---

### Fase 5 — Semana 5: Analista — Prévia e Ferramentas Analíticas

**Objetivo:** Mostrar o formato do resultado em amostra antes de gastar recursos, e ter os métodos de cruzamento.

**Tarefas:**
- Ferramentas analíticas sobre `events`/`signals`: `co_occurrence`, `lead_lag`, `correlate`, `anomalies`
- Testes com **dados sintéticos de efeito conhecido** (efeito plantado deve ser encontrado; ruído puro não)
- Estratégias de amostra (espacial, temporal, aleatória com semente) e componente marcado "PRÉVIA"
- Estimativa de custo (linhas, tempo, chamadas à LLM) a partir do catálogo
- Fluxo de aprovação: botões Executar completo / Ajustar plano / Cancelar; orçamento aprovado verificado no servidor
- Cache de resultados por (plano, versão dos dados)

**Critério de saída:** Pergunta "cortes de vala acontecem em vias recém-recapeadas mais do que o acaso explica?" percorre triagem → plano → prévia → aprovação → execução. Verificado em 12/12/2026 em produção, pela interface (botões Gerar prévia e Executar completo) e por `scripts/eval-study.mjs`. Na rodada final do script, 5 das 6 perguntas de estudo de `eval/questions.yml` percorreram o fluxo inteiro; a sexta (q15) ficou sem resposta do modelo no chat e passou ao ser repetida. Prévias e execuções completas levam de 0,2 a 1,8 s. Na pergunta do critério, por célula H3 e com janela de 2 anos: 33.356 pares contra 33.698 esperados ao acaso, razão 0,99, dentro da faixa do acaso (0,989 a 1,01); o nível segue Descritivo até a revisão crítica da Fase 6. Decisões tomadas na fase (detalhe no PRD, seções 8.4, 8.8 e 8.9):
- os métodos rodam no servidor por botão, não como ferramentas do modelo; a prévia e a execução não fazem nenhuma chamada ao modelo;
- o SQL só agrega `signals`; a estatística roda em funções puras com semente fixa, testadas com efeito plantado e com ruído puro;
- a amostra sorteia unidades espaciais, não eventos;
- o servidor refaz o plano e recusa executar se o custo aprovado mudou;
- regras novas do plano: coocorrência na mesma célula, defasagem só com série mensal, normalização só onde unidades se comparam entre si.

---

### Fase 6 — Semana 6: Analista — Revisão Crítica e Rigor

**Objetivo:** Nenhum resultado chega ao usuário sem revisão técnica.

**Tarefas:**
- `lib/analyst/review.ts`: verificações determinísticas (amostra mínima, esperado ao acaso, normalização, sazonalidade, artefatos, Simpson, cobertura)
- Permutação para o esperado ao acaso; Benjamini-Hochberg quando houver múltiplos testes
- Segunda chamada à LLM com papel de revisor (recebe plano, números e checklist; devolve aprovação, rebaixamento ou bloqueio com motivo)
- Níveis de confiança (Descritivo, Associação fraca, Associação consistente) e filtro de linguagem causal
- Componente de resultado de estudo: gráfico de efeito, método, SQL, amostra, ressalvas, nível de confiança
- Registro reprodutível de cada estudo (pergunta, plano, SQL, semente, versão dos dados)

**Critério de saída:** Estudos com efeito sintético plantado saem como "Associação consistente"; estudos sobre ruído saem como "Descritivo" ou bloqueados.

---

### Fase 7 — Semana 7: Descobertas, Território e Extensibilidade

**Objetivo:** A plataforma procura sozinha, permite navegar pelo território e prova que aceita novas fontes sem código.

**Tarefas:**
- Job de descobertas na ingestão (PRD seção 9) com revisão crítica e tabela `findings`
- Feed de descobertas (página sem LLM) com botão "aprofundar no chat"
- Ficha do território: busca por endereço, rua ou ward; sinais de todas as fontes em linha do tempo e mapa; botão "estudar este lugar"
- Módulo Dig-Once: ferramentas e regras de descoberta para cortes × recapeamento
- **Prova de extensibilidade:** adicionar um 6º dataset (`road_restrictions` ou `climate_daily_toronto`) **apenas com manifesto** e mostrar um cruzamento novo no chat sem alterar código

**Critério de saída:** Feed com descobertas revisadas (ou registro de que nenhuma passou); 6º dataset cruzável na mesma ingestão.

---

### Fase 8 — Semana 8: Qualidade da IA, Segurança e Desempenho

**Objetivo:** Garantir qualidade das respostas, segurança e velocidade.

**Tarefas:**
- `npm test` (sem LLM) no CI a cada push
- `npm run eval`: meta de 90% em triagem e escolha de ferramenta; ordenar modelos gratuitos pelo resultado
- `npm run qa`: conversas completas, incluindo usuário que insiste numa pergunta ruim
- Testes negativos de SQL malicioso sintético (`COPY`, `ATTACH`, `read_csv('http...')`, `INSTALL`, múltiplas instruções) e de tentativa de pular a aprovação
- Medir latências contra as metas do PRD; acessibilidade WCAG 2.2 AA

**Critério de saída:** Metas de avaliação, guardrails e latência atingidas ou desvios registrados.

---

### Fase 9 — Semana 9: Automação Ponta a Ponta e Documentação

**Objetivo:** Sistema rodando sozinho e repositório autoexplicativo.

**Tarefas:**
- Passo no `daily_pipeline.yml` do `toronto-infrastructure-lakehouse` enviando `repository_dispatch` (token de escopo mínimo)
- Acompanhar 7 dias de ingestão e descobertas sem falha
- `docs/como-adicionar-um-dataset.md` (manifesto passo a passo)
- `docs/analista.md` (fluxo, critérios, níveis de confiança, exemplos de perguntas recusadas)
- README final, ADRs (banco, eixos comuns, padrão de ferramentas, Analista), diagrama

**Critério de saída:** 7 dias sem falha; documentação completa.

---

### Fase 10 — Semana 10: Demo e Lançamento Público

**Objetivo:** Projeto pronto para uso e leitura pública.

**Tarefas:**
- Vídeo de 3 min mostrando: uma pergunta ruim sendo reformulada; um estudo com plano, prévia, aprovação e resultado revisado; uma descoberta do feed; a ficha de uma rua; o 6º dataset entrando por manifesto
- GIF da demo no README
- Repositório público, com README e README_HOW_IT_WORKS revisados

**Critério de saída:** Projeto finalizado, documentado e público.

---

## Trilha de interface: mesa de estudo

Proposta completa em [`docs/proposta-mesa-de-estudo.md`](docs/proposta-mesa-de-estudo.md). O centro da tela passa a ser um estudo com até 5 fontes, um recorte comum (região e período), painel em abas (mapa, artefatos, caderno) e catálogo filtrável dos 557 datasets. Corre em paralelo às fases do Analista e não altera o banco nem as regras de linguagem.

| Fase | Entrega | Estado |
| :--- | :--- | :--- |
| **M1** | Recorte comum aplicado às ferramentas e na URL; caderno com fixar e exportar; tema escuro padrão com alternância | concluída (b728a5a): recorte em `lib/chat/recorte.ts`, caderno em `lib/notebook.ts` e `components/study/` |
| **M2** | Slots de até 5 fontes; ferramentas e prompt restritos à seleção; ficha da fonte; fontes sugeridas pela pergunta | concluída (138871a): seleção em `lib/chat/fontes.ts` e `GET /api/fontes`; termos de sugestão no campo `keywords` dos manifestos |
| **M3** | Mapa do estudo com camadas; artefatos manipuláveis via `/api/query` | concluído (df4c8a1): painel em abas (Mapa, Artefatos, Caderno); camadas por ward no período do recorte (`/api/estudo/camadas`), clique no mapa ou na tabela recorta a região; artefatos guardados no navegador, editados sem o modelo, seguem o recorte e fixam retratos no caderno |
| **M4** | Catálogo completo com metadados diários, filtros, lentes e fila de inclusão | concluído (c04d6f7): rotina diária `catalogo.yml` grava `public/catalogo.json` (557 datasets, 71 prontos para cruzar, 290 KB) e commita só quando algo muda; busca em português, lentes, facetas com contagem, etiquetas removíveis e dica de resultado vazio; ficha separa atualização do portal e período coberto; pedidos de inclusão no Blob privado (`/api/pedidos`, só dataset e hora) |
| **M5** | Estudo exportável; banco em um arquivo por dataset, aberto por seleção | concluído: dados (ba7858c), 119 fontes da camada Study carregadas sob demanda como views, ver [ADR-002](docs/adr/002-fontes-study-sob-demanda.md); exportação do caderno em relatório HTML autônomo, pronto para imprimir em PDF (A4, capa, sumário, gráficos simples, cabeçalho de tabela repetido, ressalvas e consulta opcional). O link assinado foi descartado em 13/12/2026 por decisão do usuário: a exportação cobre o compartilhamento sem guardar estudos no servidor |

**Exploração de dados brutos, aba Dados (decidido em 13/12/2026).** Registros das fontes do estudo em grade, só leitura. O usuário nunca escreve SQL: um filtro avançado (condições por tipo de coluna, em grupos E/OU) edita uma ficha, e o servidor monta a consulta no banco travado, com valores como parâmetros. Textos longos aparecem cortados na grade; o CSV traz o texto inteiro.

| Etapa | Entrega | Estado |
| :--- | :--- | :--- |
| **D1** | Grade com colunas escolhidas e reordenadas, filtro avançado (até 3 níveis de grupo e 30 condições), ordenação por até 3 colunas, páginas de 100, recorte do topo pelos eixos comuns, CSV de até 10 mil linhas, consulta gerada visível; "i" da fonte e de cada coluna com dicionário e perfil sob o filtro (preenchimento, distintos, quartis, histograma, valores mais comuns clicáveis) | concluída (678ccca): `lib/queries/tabela.ts`, `POST /api/tabela`, `components/study/Tabela.tsx`; testes de banco em todas as fontes curadas e numa fonte Study (centenas de consultas em 7 s no CI) |
| **D2** | Descrições das colunas das fontes automáticas a partir do dicionário do portal (rotina diária do catálogo); formatação condicional (escala, barra, destaque por regra, com limites da coluna inteira); ficha do registro com "ver no mapa"; contar por coluna como artefato; fixar a vista no caderno | concluída (fff49c5): `public/dicionario.json` com notas de 90 das 127 fontes automáticas (2.529 colunas), mostradas como nota do portal sem revisão; formatação em `lib/study/formatacao.ts` (escala, barra a partir do zero, divergente, destaque); ficha do registro com mapa e recorte no ward; contar por coluna só quando a consulta estruturada reproduz o filtro igual (condições com E) |
| **D3** | Assistente que preenche o filtro avançado, em português, inglês e francês (o modelo devolve a ficha, o usuário revisa as condições antes de aplicar) | concluída (13/12/2026): caixa "Descreva o filtro" no filtro avançado, `POST /api/tabela/assistente`, prompt e validação em `lib/queries/filtro_assistente.ts`. O modelo vê só nomes, tipos, descrições e valores conhecidos das colunas, nunca registros nem SQL; cada condição e ordenação passa pela validação da ficha, o que não valida é descartado e listado; a ordenação sugerida só vale ao aplicar. Conta na cota diária de perguntas |

**Acesso híbrido aos dados (decidido em 12/12/2026).** O app não consulta o catálogo da prefeitura a cada pergunta: cruzamentos, normalização, agregações e o Analista continuam no banco travado, gerado do lakehouse no Hugging Face. Do catálogo direto (API pública do CKAN) vêm só (1) os metadados dos 557 datasets, lidos uma vez por dia por uma rotina do GitHub Actions e gravados num JSON estático (fase M4), e (2) leituras descritivas dos datasets ainda não ingeridos (contagem, amostra para a ficha), feitas em código fora do banco, com cache e limite de linhas. Motivos: a API não cruza fontes nem calcula os eixos comuns, não garante a remoção de dados pessoais, depende da disponibilidade do site e deixaria o resultado irreprodutível; o banco local responde em milissegundos e o custo continua zero.

**Dados de estudo no lakehouse, carregados sob demanda (decidido e implantado em 12/12/2026, lakehouse e app).** Todos os dados de estudo ficam no lakehouse do Hugging Face. O app mantém o banco curado num arquivo DuckDB versionado (hoje num dataset público do Hugging Face; ver ADR-001, A3) (5 fontes, dicionário revisado, testes de dados) e carrega sob demanda as fontes da camada Study escolhidas no estudo, como views sobre os arquivos baixados para o disco da função, travadas antes de qualquer SQL da IA ([ADR-002](docs/adr/002-fontes-study-sob-demanda.md)). Medição na Vercel (iad1): 5 arquivos de 344 MB em 2,6 s com cerca de 200 MB de memória; tabelas em memória ou arquivo em `/tmp` não cabem no pior caso. Estado do lakehouse (`toronto-infrastructure-lakehouse`, PRs 1 a 12, conferido em 12/12/2026):

- **Catálogo:** de 57 para 127 entradas (70 novas, entre datasets e arquivos por período ou camada), escolhidas por estarem ativas, terem pelo menos 1.000 linhas e um eixo de cruzamento verificado coluna a coluna. Inclui água, redes viária, cicloviária e de pedestres, segurança viária, mobiliário urbano, atrasos da TTC, equipamentos, segurança pública, inspeções, SolarTO, limites de lotes, zoneamento (10 camadas), perfis de bairro (4 censos), fiscalização municipal e incidentes dos bombeiros (12 períodos). Tamanho publicado: Silver 738 MB (127 arquivos), snapshots e Gold 51 MB, camada Study 841 MB (128 arquivos).
- **Atualização:** o pipeline existente roda três vezes por dia (03:47, 12:47 e 21:17 UTC) e só reprocessa o que mudou na fonte (hash); cada dataset tem intervalo de verificação pela frequência declarada. Uso de Actions: cerca de 3 minutos por execução completa, bem dentro dos 2.000 minutos mensais gratuitos.
- **Camada Study (enriquecimento automático):** passo novo do pipeline que gera `study/<dataset>.parquet` e `study/manifest.json` para os datasets que mudaram. Acrescenta lat/lon, H3 res. 9, ward (25 wards, pelo endereço oficial mais frequente na célula ou pela coluna da fonte, descartando números do modelo antigo de 44 wards) e período (mês ou ano da coluna de data, inclusive datas em texto). Remove contatos e identificação de pessoas, que a Silver preserva por decisão do mantenedor. Testes antes de publicar: coordenadas em Toronto, ward entre 01 e 25, nenhuma coluna pessoal.
- **Geocodificação por texto, só com referências oficiais do lakehouse:** endereço (número e rua padronizados contra `address_points`), identificador de endereço ou interseção (`geo_id`), nome de lugar oficial (estações da TTC, com apelidos), interseção ("RUA A AND RUA B", só quando o par aponta para um único local) e coordenadas MTM convertidas. Cobertura: Committee of Adjustment 91 a 98%, pedidos de desenvolvimento 99%, fiscalização 96 a 98%, alvarás 87 a 91%, licenças comerciais 73%, atrasos da TTC 65 a 82%.
- **Limitações conhecidas:** incidentes dos bombeiros desde 2018 com 37 a 47% de coordenadas na própria fonte; retornos e garagens da TTC sem referência oficial; datasets de inventário sem data de ocorrência (46 de 127, servem para retrato atual); praias e clima com ward em cerca de 40% (pontos à beira do lago); 13 datasets sem localização nenhuma, que só cruzam pelo tempo (entre eles `building_violations`, `wys_stationary_monthly`, `capital_projects` e `development_charge_revenues`); `building_violations` com datas desde 1970-12, provável data vazia lida como 1970, a tratar com um teste de faixa de datas.
- **No app (M5, concluído em 12/12/2026):** o `study/manifest.json` é o manifesto das fontes automáticas (validado: nome em `[a-z0-9_]`, arquivo `study/<nome>.parquet`); os manifestos do app continuam mandando nas 5 curadas. Ward das curadas comparado com a camada Study: 96,2% (alvarás) a 100% (pontes) iguais, sem motivo para trocar o método. Sem fontes escolhidas, o chat usa só as curadas; o seletor tem busca e grupos. Pendências: fontes automáticas sem dicionário de colunas revisado; métrica única (`registros`); linhas (vias, calçadas, redes) entram como ponto, sem as células atravessadas.

---

## Requisito: idiomas (decidido em 13/12/2026)

O português do Brasil continua o idioma padrão até nova decisão. Por serem dados canadenses, o site precisa funcionar por inteiro também em inglês e francês, as línguas oficiais do Canadá. "Por inteiro" quer dizer:

- Interface: textos, rótulos, avisos, mensagens de erro e ajuda.
- Respostas da IA, triagem, plano e revisão crítica no idioma escolhido. A regra de nunca usar linguagem causal vale nos três idiomas, com os níveis Descritivo, Associação fraca e Associação consistente traduzidos.
- Catálogo: títulos e descrições das fontes e o dicionário das colunas. O portal já documenta em inglês; francês e português precisam de tradução revisada, sinalizada como tal.
- Formatos: números, datas e moeda conforme o idioma (pt-BR, en-CA, fr-CA).
- Relatório exportado, CSV e caderno.
- Avaliação: as perguntas de `eval/` também em inglês e francês.

### L1: base de idiomas (concluída em 13/12/2026)

- Rotas: `/` em português, `/en` e `/fr`; `/pt` volta para `/`; outro prefixo dá 404. Seletor de idioma no topo, que mantém recorte e fontes da URL.
- Dicionário em `lib/i18n/` com o texto em português como chave (`t("...")`, `tr(lang, "...")`, `m("...")` para textos guardados em constantes). Inglês e francês do Canadá, 719 chaves cada.
- Teste `tests/i18n.test.ts` (em `npm run test:unit`): toda chave do código tem tradução nos dois idiomas, com as mesmas variáveis, e nenhuma chave sobra.
- Interface inteira traduzida: chat, painel do estudo (mapa, dados, artefatos, caderno), catálogo, cartões das ferramentas, filtro avançado, formatação condicional, ficha do registro.
- Formatos de número e data por idioma (pt-BR, en-CA, fr-CA), inclusive relatório HTML e Markdown do caderno.
- Mensagens de erro das rotas `/api/*` no idioma da página (cabeçalho `x-lang` ou o caminho do Referer).
- Chat: o modelo responde no idioma da página, com os níveis de evidência traduzidos e a mesma proibição de linguagem causal. Respostas fixas (saudação, fora do escopo, sugestões iniciais) traduzidas. O filtro de escopo reconhece termos e cumprimentos em inglês e francês.

### L2: textos do servidor, catálogo, busca e avaliação (concluída em 13/12/2026)

- Ferramentas e Analista recebem o idioma da página (`buildTools(catalog, lang)`, `evaluateTriage(..., lang)`, `buildPlan(..., lang)`, `runStudy(..., { lang })`, `buildSpecQuery(..., { lang })`, `suggestNext(..., lang)`): ressalvas, detalhes e resumo da triagem, ficha "Entendi assim", exigências, plano (método, unidade, amostra, correções, riscos), regras de apresentação, ressalvas e avisos do estudo, rótulos e tratamentos da consulta estruturada e sugestões de próximo passo saem em inglês ou francês. O que vai só para o modelo (descrições das ferramentas, instrução `next`) continua em português.
- Erros mostrados ao usuário estendem `I18nError` (`TableError`, `SpecError`, `PlanError`, `StudyError`, `CatalogError`): `message` em português para o modelo e os logs, `in(lang)` na rota.
- Catálogo: bloco `i18n` (en, fr) nos manifestos, validado por `catalog/schema.json` e por `ingestion/catalog.py` (mesmas colunas, valores e número de ressalvas); títulos dos conceitos em `catalog/concepts.yml` (coluna `i18n` em `catalog_concepts`). `localizeCatalog(catalog, lang)` aplica as traduções; as fontes da camada Study ganham os textos gerados nos três idiomas. Os textos novos só chegam à produção depois de reconstruir o banco (workflow de ingestão); até lá, o catálogo aparece em português.
- Busca: os termos de sugestão de fontes somam os `keywords` dos três idiomas; a busca do catálogo do portal entende sinônimos em francês e plurais em inglês.
- Detecção de pergunta causal, de previsão e de associação (rede de segurança da triagem) em inglês e francês.
- Avaliação: `eval/questions.en.yml` e `eval/questions.fr.yml` (as mesmas 34 perguntas e vereditos); `npm run eval -- --lang en|fr`.

Fica em aberto:

- Títulos das fontes automáticas da camada Study vêm do manifesto do lakehouse, só em português. Traduzi-los pede título em inglês e francês no manifesto publicado pelo `toronto-infrastructure-lakehouse`.
- O catálogo do portal (`public/catalogo.json`, 557 itens) segue em inglês, a língua da fonte, nas três versões.

Código novo deve passar todo texto de interface pelo dicionário e todo número ou data pelos formatadores do idioma.

## Próximos passos após a v1 (v1.1)

- `forecast` e `explain_change`
- Módulos Permit Audit e Bridge Preservation sobre o mesmo núcleo
- Limites de bairros e wards publicados no lakehouse (exploração por bairro)
- Novos datasets por manifesto: tráfego, clima, autuações, pipeline de desenvolvimento, Committee of Adjustment
- Cotas persistentes do chat no Upstash Redis (plano gratuito): cota diária por sessão e por IP compartilhada entre as instâncias, no lugar da contagem em memória de `lib/chat/budget.ts` (ver `docs/estudo-jornada-custo-guardrails.md`, seção 9; requer ADR, pois é um serviço externo novo)

---

## Riscos do Cronograma

| Risco | Probabilidade | Impacto | Mitigação |
| :--- | :--- | :--- | :--- |
| H3 e geração genérica de eventos mais trabalhosos que o previsto | Média | Alto | Começar pelos 2 datasets do Dig-Once; generalizar depois |
| Triagem com modelos gratuitos abaixo da meta | Média | Alto | Regras determinísticas fazem a maior parte; ampliar `eval`; trocar modelo |
| Rigor estatístico atrasar as entregas visíveis | Média | Médio | Fases 4–6 entregam componentes utilizáveis a cada semana |
| Opção A do banco não cabe na Vercel | Média | Médio | MotherDuck com o mesmo SQL |
| Modelos gratuitos instáveis | Alta | Médio | Fallback automático; `eval` reexecutado |

---

## Critério de Conclusão

1. Ingestão e descobertas rodam sozinhas, disparadas pelo lakehouse, há 7 dias sem falha.
2. O núcleo (catálogo, eventos, sinais, normalizadores) cobre os 5 datasets e um 6º adicionado só por manifesto.
3. O Analista executa o fluxo completo (triagem, plano, prévia, aprovação, execução, revisão, apresentação) e atinge ≥ 90% na avaliação de triagem.
4. O feed de descobertas, a ficha do território e o módulo Dig-Once funcionam.
5. Os guardrails de segurança e de aprovação estão cobertos por testes.
6. O app está na Vercel; a documentação explica como adicionar um dataset.
7. O repositório está público, com a documentação de funcionamento.
