# Parte 1 — Diagnóstico e análise crítica

**Data:** 13/12/2026
**Escopo:** estado do repositório em `main` (commit `879ae2a`), sem alterações de código.
**Documento-mãe:** [analise_e_plano_melhorias.md](analise_e_plano_melhorias.md). Plano de ação: [plano_acao.md](plano_acao.md).

Convenção: cada achado tem um identificador (`D-xx`) usado no plano de ação. Referências a código usam caminho relativo à raiz do repositório e linha.

---

## 0. Linha de base: o que existe hoje

O projeto está bem acima da média de "chat sobre dados abertos". A decisão central (o código decide, o modelo interpreta; o banco impõe os limites) está implementada de fato, não só documentada.

| Camada | Implementado | Pendente em relação ao PRD/Roadmap |
| :--- | :--- | :--- |
| Ingestão | Manifestos validados por esquema, limpeza SQL versionada, `events`/`event_cells`/`signals`/`normalizers`, testes de dados que bloqueiam a publicação, impressão digital (fontes + código), publicação versionada no Blob com ponteiro | Job de descobertas (`findings`), disparo pelo lakehouse (`repository_dispatch`) a confirmar em produção |
| Banco | DuckDB `READ_ONLY`, `enable_external_access=false`, `lock_configuration=true`, uma instrução SELECT, tempo e linhas limitados, valores como parâmetros | Isolamento da instância de estudo por seleção de fontes (ver D-07) |
| Fontes Study | 127 fontes do lakehouse sob demanda como views, colunas pessoais filtradas por nome, orçamento de disco com LRU | Dicionário revisado, métrica além de `registros`, linhas como células atravessadas |
| Agente | Triagem obrigatória imposta pelo servidor (`prepareStep`), `query_data` estruturado (SQL gerado em código), cache de resultados, sugestões em código, resumo assinado (HMAC) no lugar do histórico do cliente, filtro de escopo por regras | Revisão crítica (Fase 6), verificação de números citados, roteamento de modelos por tarefa |
| Analista | Triagem por regras sobre o catálogo, plano revalidado no servidor, prévia sem LLM, aprovação de custo verificada, coocorrência/defasagem/correlação/anomalias com semente fixa | `lib/analyst/review.ts` não existe; todo resultado sai como "Descritivo provisório" (`lib/analyst/study.ts:171`) |
| Interface | Chat + painel (Mapa, Dados, Artefatos, Caderno), recorte comum na URL, catálogo de 557 datasets, filtro avançado com assistente, relatório HTML exportável, pt/en/fr | Feed de descobertas, ficha do território, módulo Dig-Once, modos por persona |
| Qualidade | `test:db`, `test:unit`, `eval` de triagem (32/32), eval direto (12/12), eval de estudo (2 perguntas) | Avaliação de exatidão numérica, repetição (variância), CI em todo push |

Leitura geral: a arquitetura está correta para o problema. Os riscos que sobram não são de "falta de guardrail", e sim de **rigor estatístico ainda incompleto**, **coerência de versão e frescor dos dados no servidor**, **custo fixo de chamadas por pergunta** e **experiência única para três personas diferentes**.

---

## 1. Arquitetura de sistema e pipeline de dados

### 1.1 Ingestão e atualização

**Pontos fortes**

- Build atômico: o banco é montado em arquivo temporário e só substitui o anterior se os testes de dados passarem (`ingestion/build_db.py:170-224`).
- Contratos derivados do manifesto: colunas proibidas carregadas, colunas documentadas inexistentes, colunas sem descrição, cobertura espacial/temporal mínima, envelope geográfico de Toronto, `event_id` único, sinais não vazios por nível (`ingestion/checks.py`).
- Impressão digital combinando `sha256` das fontes no `status.json` do lakehouse e hash do código de ingestão (`ingestion/fingerprint.py`): evita rebuild sem mudança.
- Publicação versionada com ponteiro `db/current.json` (`scripts/blob-db.mjs`), o que permite troca sem deploy.

**Achados**

- **D-01. O servidor não relê o ponteiro do banco.** `resolveDbSource()` resolve `db/current.json` uma vez por instância e guarda para sempre (`lib/db/source.ts:73-87`). Uma instância de vida longa continua servindo a versão antiga indefinidamente. A meta do PRD ("base atualizada em até 2 h após cada publicação", seção 2) depende hoje da reciclagem de instâncias, que não é controlada pelo app.
- **D-02. Cache de consultas sem versão dos dados.** `lib/db/cache.ts:9-12` afirma que o banco "é trocado só por um deploy novo", o que contradiz o ADR-001 (troca por ponteiro, sem deploy). A chave também não inclui a composição da instância de estudo: `events` e `signals` mudam quando uma fonte Study é carregada (`lib/db/connection.ts:159-160`), então um `run_query` sobre `events` sem filtro de `dataset` pode devolver resultado em cache de outra composição. O cache dos estudos (`lib/analyst/study.ts:84-111`) inclui a versão; o cache de consultas não.
- **D-03. Fontes Study sem testes de dados no app.** O app valida o formato do manifesto do lakehouse (`lib/db/study_sql.ts:36-66`), mas não roda nenhum teste de conteúdo ao carregar (faixa de datas, ward entre 01 e 25, coordenadas no envelope). O Roadmap registra que `building_violations` tem datas desde 1970-12 (provável data vazia lida como 1970). Hoje isso entra em `signals` e em qualquer série temporal.
- **D-04. Descobertas, ficha do território e Dig-Once não existem.** Nenhuma ocorrência de `findings`, `review.ts` ou ficha territorial no código. O PRD trata o feed como um dos três pilares do produto ("a plataforma também procura sozinha"). É a maior distância entre o que o README promete e o que roda.

### 1.2 Esquema e metadados

**Pontos fortes:** manifesto por dataset com dicionário de colunas (significado, unidade, armadilha, valores codificados), bloco `i18n`, `catalog/concepts.yml` dizendo onde cada conceito aparece e como cruzar, comentários no próprio banco, cobertura medida por coluna na ingestão.

**Achados**

- **D-05. A semântica temporal de cada fonte é implícita.** O manifesto declara `start`, `end` e `granularity`, mas não declara o **tipo** de tempo: evento pontual, intervalo de atividade, previsão (cortes de vala usam `proposed_from_date`, data prevista, não realizada), ou retrato sem data (46 das 127 fontes Study, às quais o app atribui 1º de janeiro do ano da leitura: `lib/db/study_sql.ts:96-99`). As regras do plano e da triagem não sabem distinguir esses tipos; o efeito só aparece indiretamente (sobreposição temporal pequena). Um retrato de inventário entra em `signals` como se todos os registros tivessem ocorrido naquele ano.
- **D-06. Regras específicas de dataset dentro do código genérico.** `lib/analyst/plan.ts:248` escolhe `road_km` como normalizador quando a fonte é linha **ou** se chama `utility_cut_permits`. É pequeno, mas fere a regra 5 do projeto (nada par a par, tudo por manifesto) e não escala para as 127 fontes Study. O normalizador adequado deveria ser atributo do manifesto (`normalize_by: road_km`).

### 1.3 Cruzamento entre datasets públicos heterogêneos

Esta é a parte mais difícil do produto e onde o projeto acertou a estratégia (eixos comuns em vez de JOIN par a par). Os riscos residuais abaixo são reais e afetam a acurácia.

| Desafio | Como o projeto trata hoje | Risco residual | Iniciativa |
| :--- | :--- | :--- | :--- |
| **Chaves inconsistentes** | `geo_id` resolvido no núcleo contra `address_points` e `intersection_file`, com deduplicação de interseções repetidas (`ingestion/core.py:212-234`); `client_name` (310 grafias) agrupado por mapa de regex; nome de rua marcado como chave não confiável em `concepts.yml` | Taxa de casamento por cruzamento não aparece para o usuário: o resultado de `query_data` com `cross` não mostra quantos registros de cada lado ficaram sem par nem por quê (sem localização, interseção, fora do período). O analista não consegue validar o join | P1-04 |
| **Granularidade espacial** | H3 res. 9 como unidade, ward por maioria de pontos de endereço na célula (`ingestion/core.py:178-186`), linhas contadas em todas as células atravessadas (`event_cells`) | (a) Só existe uma resolução: o problema da unidade de área modificável (MAUP) não é testado; um resultado que só aparece em res. 9 não é comparado com res. 8 ou com a vizinhança imediata (k-ring 1). (b) Coocorrência exige a mesma célula: dois eventos a 20 m, em células vizinhas, não contam. (c) Ward por maioria erra na fronteira (96,2% a 100% de concordância com a camada Study). (d) Nas fontes Study, linhas (vias, calçadas, redes) entram como um ponto | P0-02, P2-03 |
| **Granularidade temporal** | Plano recusa unidade de tempo mais fina que a da fonte (`lib/analyst/plan.ts:224-231`); concepts recomendam o grão mais grosso | (a) Datas anuais caem em 1º de janeiro: em `trend_over_time` mensal, um recapeamento anual vira pico em janeiro. (b) Intervalos são reduzidos ao início: `signals` usa só `t_start` (`ingestion/core.py:286`); "obras ativas no mês" não existe como sinal. (c) Data prevista e data realizada são tratadas igual | P1-05 |
| **Defasagem de atualização** | Cada fonte tem `refresh` e `tMin`/`tMax` medidos; o plano recusa período sem dados de uma fonte (`lib/analyst/plan.ts:232-236`) | O plano não recorta o período à **interseção** das coberturas: basta cada fonte ter algum dado no período. Em defasagem e anomalias, os meses depois do último dado de uma fonte viram **zeros** (`toMatrix` preenche ausência com 0, `lib/analyst/stats.ts:210-221`), o que confunde "não houve" com "ainda não publicado". O último mês, parcial, também entra como mês completo | P0-02, P1-05 |
| **Qualidade desigual** | Cobertura por coluna medida e usada na triagem (`COVERAGE_FAIL` 10%, `COVERAGE_WARN` 50%); ressalvas obrigatórias | A falta de localização não é aleatória: cortes em interseção (34%) e alvarás sem endereço (9%) têm perfil diferente dos localizados. A ressalva diz a taxa, mas nenhum resultado compara localizados e não localizados nas dimensões disponíveis. Fontes Study entram com ressalvas geradas, sem dicionário revisado | P1-04, P2-04 |

### 1.4 Execução segura de consultas

**Pontos fortes:** a camada de banco é a mais sólida do projeto. Travas na criação da instância (`lib/db/connection.ts:67-85`), checagem de instrução única e tipo SELECT por `extractStatements` + `prepare` (`lib/db/connection.ts:219-230`), `LIMIT` externo, interrupção por tempo, testes de SQL malicioso no CI.

**Achados**

- **D-07. Uma única instância de estudo, global, para todos os usuários.** `loadStudySources` monta uma instância em memória com a **união** das fontes já carregadas e das novas (`lib/db/connection.ts:177-198`), e `getInstance()` passa a mandar **todas** as consultas para ela, inclusive as de quem usa só as fontes curadas (`lib/db/connection.ts:62-65`). Consequências: (a) a instância cresce com a soma das seleções de todos os usuários da mesma instância de função; (b) o despejo por orçamento de disco (`lib/db/study.ts:77-98`) pode remover o arquivo de uma fonte que outro usuário está usando, e a reconstrução seguinte a deixa de fora; (c) as reconstruções são serializadas (`building`), então a carga de uma fonte grande atrasa as perguntas de todos; (d) essa instância não é `READ_ONLY` e permite leitura de qualquer parquet no diretório Study (documentado no ADR-002 como aceito).
- **D-08. Limites de uso por instância.** Janela por IP e cota diária ficam na memória (`lib/http/guard.ts`, `lib/chat/budget.ts`). Já reconhecido e adiado para a v1.1 (Upstash). O cabeçalho `Origin` é a única prova de que a requisição vem da página. Para um produto público, o teto da chave na OpenRouter é a barreira real.
- **D-09. Sem estimativa de custo antes de executar SQL livre.** `run_query` executa e interrompe em 5 s. Não há `EXPLAIN` prévio nem estimativa de linhas varridas; para o banco atual (105 MB) isso é aceitável, mas com fontes Study de centenas de MB uma consulta ruim ocupa 5 s de CPU e 1 GB de memória da instância compartilhada.

### 1.5 Cache e latência

| Medida (documentada) | Valor | Leitura |
| :--- | ---: | :--- |
| Cold start com download do banco do Blob | 3,2 a 4,0 s | Dentro do critério (5 s), sem folga para crescer |
| Consulta quente | 2 a 5 ms | Banco não é gargalo |
| Pergunta direta, ponta a ponta | mediana 11,6 s antes da triagem obrigatória; cerca de 18 s depois | Gargalo é o número de chamadas ao modelo |
| Pergunta de estudo, triagem + plano | mediana 19 s | Idem |
| Prévia e execução completa | 0,2 a 1,8 s | Determinístico, rápido |

- **D-10. A latência é dominada por chamadas sequenciais ao modelo.** Uma pergunta direta faz no mínimo 4 chamadas (catálogo, triagem, consulta, texto), medido em `docs/estudo-jornada-custo-guardrails.md` seção 9. A meta do PRD (p50 < 10 s) não é atingível com 4 chamadas a modelos gratuitos, que levam de 3 a 5 s cada.
- **D-11. Caches só na memória da instância.** Resultados (`lib/db/cache.ts`), estudos (`lib/analyst/study.ts`), manifesto Study e arquivos Study se perdem a cada instância nova. Para o volume atual é suficiente; a ressalva é D-02 (chave sem versão).

### 1.6 Gestão de contexto e recuperação sobre dados tabulares

**Pontos fortes:** o servidor não confia no histórico do cliente; volta ao modelo apenas um resumo assinado por turno (pergunta, resposta, ficha, até 8 linhas de 3 resultados; `lib/chat/context.ts`). As fontes do estudo restringem o catálogo que o modelo vê (`lib/chat/fontes.ts`). Isso é, na prática, um RAG estruturado: o "documento recuperado" é a ficha do dataset, não texto livre.

**Achados**

- **D-12. `describe_catalog` devolve tudo ao modelo.** A ferramenta não define `toModelOutput` (`lib/tools/describe_catalog.ts:65-113`): o modelo recebe até 15 valores de cada dimensão, o dicionário completo das colunas e, **em toda chamada**, as colunas e comentários de seis tabelas do núcleo (`coreTables`), mesmo no modo "resumo". É o maior bloco de tokens de entrada por pergunta depois do prompt de sistema.
- **D-13. Seleção de fontes por palavra-chave.** A sugestão de fontes (`suggestFontes`) casa termos dos manifestos e do título. Funciona para as 5 curadas e para perguntas com vocabulário do domínio; com 127 fontes Study e 557 no catálogo, sinônimos e perguntas descritivas ("onde a cidade investe em ruas?") falham silenciosamente.
- **D-14. Memória de 4 turnos e ajuste por clique fora do contexto.** O ajuste sem modelo (`/api/query`) não entra no resumo assinado; a pergunta seguinte parte do resultado original (pendência registrada no estudo de jornada). Para o usuário, a conversa "esquece" o que ele acabou de ajustar.

---

## 2. Eficiência e custos

### 2.1 Anatomia do custo de uma pergunta

Custo por pergunta = soma, por chamada, de (prompt de sistema + definições de ferramentas + resumo do histórico + resultados das ferramentas do turno) x preço de entrada + (texto + raciocínio) x preço de saída. Medição registrada: de US$ 0,0148 (pergunta de cruzamento, 8 chamadas, antes das fases D/E) para US$ 0 a 0,0019 (4 chamadas, depois). O teto diário padrão é US$ 0,25 (`lib/chat/budget.ts:14`).

| Componente | Hoje | Oportunidade |
| :--- | :--- | :--- |
| Chamadas por pergunta direta | 4 (catálogo, triagem, consulta, texto) | 2: triagem por regras quando não há sinal de estudo, triagem e especificação da consulta na mesma saída estruturada |
| Chamada de escopo nos casos duvidosos | Usa a mesma cadeia do modelo principal (`app/api/chat/route.ts:196-211`) | Modelo pequeno dedicado; resposta de 1 token |
| Saída por chamada | `maxOutputTokens` 4.000 (`app/api/chat/route.ts:46`) | Limite por etapa: triagem e plano saem em JSON curto; texto final em até 3 frases |
| Passos por turno | até 8 (`lib/analyst/routing.ts:28`) | Orçamento por etapa (o estudo de jornada já propõe) |
| Contexto do catálogo | Saída integral de `describe_catalog` (D-12) | `toModelOutput` compacto; núcleo só sob pedido |
| Cache de prompt | `{{today}}` na terceira linha do prompt; instruções de fontes e recorte anexadas ao sistema; ferramentas com enums gerados do catálogo do estudo | Prefixo estável (sistema + ferramentas sem enums variáveis); dados variáveis na mensagem do usuário |

### 2.2 Roteamento de modelos

- **D-15. O roteamento é por disponibilidade, não por tarefa.** `lib/llm.ts` monta grupos de fallback (até 3 modelos por grupo na OpenRouter, pagos e gratuitos separados, NVIDIA como reserva). Todas as tarefas (escopo, triagem, plano, texto, assistente de filtro) usam a mesma ordem. A triagem e o plano são as únicas etapas que exigem raciocínio; escopo, assistente de filtro e redação final funcionam com modelos pequenos. A interface ainda expõe a escolha do modelo a qualquer usuário (`components/chat/ChatApp.tsx:228-240`).

### 2.3 Pré-agregações

**Ponto forte:** `signals` (unidade x período x dataset x métrica x dimensão) já é o cubo certo para os métodos; os estudos rodam em 0,2 a 1,8 s.

- **D-16. Faltam agregados que eliminariam trabalho em tempo de pergunta.** (a) Matriz de compatibilidade entre fontes (sobreposição de meses, células com as duas, grão comum), hoje recalculada pela triagem a partir de `tMin`/`tMax` e ignorando a sobreposição espacial real; (b) perfis de coluna das fontes curadas (preenchimento, distintos, quartis), recalculados pela aba Dados a cada abertura; (c) níveis H3 superiores (res. 7 e 8) para sensibilidade de escala.

### 2.4 Paginação e amostragem

- Aba Dados: páginas de 100, CSV até 10 mil linhas, perfil sob o filtro. Adequado.
- `run_query`: até 500 linhas na interface, 50 para o modelo (`lib/tools/run_query.ts:44-52`). Adequado.
- **D-17. A prévia espacial usa sempre as mesmas duas wards** (10 e 23; `lib/analyst/plan.ts:88`). É reprodutível, mas não é representativa: a ordem de grandeza mostrada na prévia é a dessas duas wards, e um usuário que repete a prévia em outro estudo vê sempre o mesmo recorte. O PRD fala em amostra representativa (uma central, uma periférica); duas wards fixas não cobrem a heterogeneidade da cidade.

### 2.5 Prevenção de alucinação numérica

**Pontos fortes:** todo número vem de ferramenta; `query_data` gera o SQL e devolve a contagem de registros usados e os tratamentos aplicados; apresentação escolhida por regras (`lib/presentation.ts`); o texto do modelo é limitado a três frases depois do componente.

**Achados**

- **D-18. Nenhuma verificação dos números escritos no texto final.** O modelo vê até 50 linhas e pode calcular percentuais, diferenças e totais por conta própria. Não existe checagem pós-geração de que cada número citado existe no resultado ou é derivável dele (proposta na seção 4.7 do estudo de jornada, não implementada).
- **D-19. Linguagem causal controlada só por prompt e por avaliação.** Não há filtro na saída. A rede de segurança de termos causais existe na triagem (entrada), não no texto gerado. Com modelos gratuitos trocados por fallback, a obediência ao prompt varia.
- **D-20. Mapa coroplético pode sair com contagem bruta.** `choosePresentation` escolhe "mapa" para wards (8 ou mais) e células sem verificar se a medida está normalizada (`lib/presentation.ts:17-35`). O PRD (seção 8.6) diz "nunca contagem bruta em áreas de tamanhos diferentes". O prompt pede `normalize`, mas a regra não impõe.

---

## 3. Experiência por persona

### 3.1 Usuário leigo ou cidadão

**O que já ajuda:** perguntas de exemplo clicáveis, resposta fixa para cumprimento e fora do tema, cartão "Entendi assim", veredito "reformular" com alternativas em botões, ressalvas visíveis, três idiomas, tema claro e escuro.

| Achado | Evidência | Efeito |
| :--- | :--- | :--- |
| **D-21. Vocabulário técnico na superfície** | "célula H3", "ward", "km de via", "Descritivo" aparecem sem explicação; o subtítulo da página diz "cruzados por célula H3, ward e mês" (`components/chat/ChatApp.tsx:220`) | O cidadão não entende o que está vendo nem o que o nível de confiança significa |
| **D-22. Seletor de modelo exposto** | `components/chat/ChatApp.tsx:228-240` lista os identificadores dos modelos | Ruído sem valor para leigos; convida a trocar para um modelo pior |
| **D-23. Conversa perdida ao recarregar** | `useChat` guarda as mensagens só na memória; o caderno vai para o navegador, a conversa não | Quem recarrega perde o fio e o contexto assinado |
| **D-24. Limitações apresentadas como lista de ressalvas** | Cada cartão traz ressalvas técnicas em sequência | Falta uma frase de "o que este número não diz" em linguagem simples, com a ressalva principal primeiro |
| **D-25. Texto pequeno** | Uso amplo de `text-xs` e `text-[11px]` em cartões e rodapés | Leitura difícil e risco para WCAG 2.2 AA (redimensionamento e contraste em tema escuro) |

### 3.2 Data analyst

**O que já ajuda:** SQL visível nos resultados, aba Dados com filtro avançado (grupos E/OU, até 30 condições), perfil de coluna, ficha do registro, CSV, artefatos editáveis sem modelo, caderno exportável (Markdown, CSV, relatório HTML), ajuste por clique.

| Achado | Evidência | Efeito |
| :--- | :--- | :--- |
| **D-26. Join sem painel de validação** | `query_data` com `cross` devolve o resultado e os tratamentos, não a taxa de casamento por lado nem a cardinalidade | O analista não consegue auditar o cruzamento, que é exatamente o que a plataforma vende |
| **D-27. Caderno sem versão dos dados** | `NotebookEntry` não tem `dataVersion` nem a ficha (`spec`) da consulta (`lib/notebook.ts:10-24`); só os estudos mostram a versão (`components/tools/StudyResult.tsx:244`) | Um retrato exportado não diz de quando são os dados; não é reexecutável |
| **D-28. Exportação limitada a CSV/HTML** | CSV até 10 mil linhas; sem Parquet, sem a ficha JSON | Reprodução fora da plataforma exige refazer a consulta à mão |
| **D-29. Estado do estudo só na URL e no navegador** | Recorte e fontes na URL; artefatos e caderno no `localStorage` | Não há como entregar a um colega o estudo inteiro além do relatório HTML (decisão consciente do produto, registrada no Roadmap) |

### 3.3 Data scientist

**O que já ajuda:** métodos com semente fixa, permutação, SQL de cada etapa do estudo, testes com efeito plantado e ruído puro, versão dos dados no resultado do estudo.

| Achado | Evidência | Efeito |
| :--- | :--- | :--- |
| **D-30. Revisão crítica ausente** | `lib/analyst/review.ts` não existe; todo estudo sai "Descritivo provisório" (`lib/analyst/study.ts:171`) | Os níveis "Associação fraca/consistente" nunca são atribuídos; o diferencial de rigor do PRD ainda não está no produto |
| **D-31. Defasagem escolhe o melhor lag sem corrigir pela escolha** | `leadLag` calcula a faixa do acaso por defasagem e escolhe o maior `r` (`lib/analyst/stats.ts:259-290`) | Com 7 defasagens testadas, a chance de uma delas cair fora da faixa por acaso é bem maior que 5% (problema de "olhar em vários lugares") |
| **D-32. Correlação assume unidades permutáveis** | `correlate` embaralha os postos entre unidades (`lib/analyst/stats.ts:301-333`) | Células H3 vizinhas e wards contíguas são autocorrelacionadas; o valor-p sai otimista. Além disso, entram só unidades com registro em ao menos uma fonte (`lib/analyst/study.ts:259`), o que condiciona a amostra |
| **D-33. Anomalias sem correção para comparações múltiplas** | Limiar fixo de 3 desvios sobre milhares de combinações unidade x mês; a única defesa é uma ressalva textual (`lib/analyst/stats.ts:349-372`) | Falsos positivos previsíveis em H3 |
| **D-34. Sem acesso reprodutível à amostra bruta** | A prévia mostra o agregado; não há download da amostra com semente nem trecho de código que reproduza a consulta a partir do parquet público | O cientista não leva o estudo para o próprio ambiente |
| **D-35. Sem controle de "caminhos que se bifurcam"** | Na mesma sessão, o usuário pode testar dezenas de pares e janelas; nada conta os testes feitos | O nível de evidência de cada estudo ignora quantos estudos vieram antes |

---

## 4. Fluência do chat nas fases da exploração

| Fase | Suporte hoje | Becos sem saída observados | Oportunidade |
| :--- | :--- | :--- | :--- |
| **Descoberta de datasets** | Catálogo de 557 datasets com lentes e facetas; `describe_catalog`; sugestão de fontes por palavra-chave; pedidos de inclusão | Pergunta sem termo do domínio não sugere fonte; o chat não oferece "ver no catálogo" quando a triagem diz "inviável por falta de fonte" | Ligar o veredito "inviável" ao catálogo e à fila de pedidos; busca por sinônimos e conceitos (D-13) |
| **Checagem de qualidade** | Cobertura por coluna, ressalvas, perfil na aba Dados | O chat não tem uma ferramenta "qualidade desta fonte" (preenchimento, datas fora da faixa, duplicatas); o usuário precisa saber que existe a aba Dados | Cartão de qualidade da fonte como resposta direta e como etapa antes do cruzamento |
| **Cruzamento** | `query_data` com `cross` por endereço, ward ou célula; modo "com" e "sem" par | Sem taxa de casamento (D-26); sem aviso quando o período não é comum às duas fontes | Painel de validação do join (P1-04) e recorte automático à interseção dos períodos (P0-02) |
| **Hipótese** | Triagem, plano, prévia, aprovação, execução | Depois do resultado completo não há próximos passos (as sugestões só aparecem no veredito "direto": `app/api/chat/route.ts:148-158`); resultado sempre "Descritivo provisório" | Sugestões depois do estudo (sensibilidade de janela, escala espacial, controle por grupo); revisão crítica (P0-01) |
| **Síntese** | Caderno com retratos fixados, relatório HTML | Não há síntese do estudo: o relatório empilha retratos sem conclusão, sem limitações consolidadas e sem lista de testes feitos | "Fechar o estudo": síntese montada em código a partir do caderno, com uma chamada de redação verificada (P1-11) |

- **D-36. A etapa da pesquisa é implícita.** O servidor distingue apenas "início" e "continuação" (`lib/chat/context.ts:246-248`). O usuário não vê em que fase está nem o que falta para concluir; o modelo também não recebe isso de forma estruturada.

---

## 5. Qualidade, observabilidade e governança

- **D-37. A avaliação mede vereditos, não números.** `eval/questions*.yml` (34 perguntas), `eval/direct_questions.yml` (12) e `eval-study` (2 a 6 perguntas) verificam veredito, ferramenta, dataset e ausência de texto causal. Nenhum conjunto compara os números respondidos com um gabarito calculado por SQL. Cada pergunta roda uma vez por rodada: com modelos gratuitos e fallback, a variância entre execuções não é medida.
- **D-38. CI não cobre todo push.** O único workflow que roda os testes TypeScript (`phase1-poc.yml`) dispara só para mudanças em `catalog/`, `db/`, `ingestion/`, `lib/db/`, `tests/` e alguns arquivos de raiz. Mudanças em `lib/analyst/`, `lib/chat/`, `lib/queries/`, `lib/tools/` ou `components/` não rodam testes nem lint no CI.
- **D-39. Observabilidade só em log de console.** O evento `chat_turn` registra passos, tokens, custo e consultas (`app/api/chat/route.ts:185-187`), mas não há agregação diária, retenção nem sinal de satisfação do usuário. Não é possível responder "qual etapa mais falha" ou "quanto custou a semana" sem ler logs brutos.

---

## 6. Matriz de riscos

| Risco | Probabilidade | Impacto | Achados | Iniciativas |
| :--- | :--- | :--- | :--- | :--- |
| Associação espúria apresentada com aparência de rigor (valor-p otimista, melhor lag sem correção, anomalias em massa) | Alta | Alto | D-30 a D-33 | P0-01, P0-02 |
| Número errado no texto final, derivado pelo modelo | Média | Alto | D-18 | P0-04 |
| Dados velhos servidos depois de nova publicação; cache misturando versões | Média | Médio | D-01, D-02 | P0-03 |
| Meses sem publicação lidos como zero em séries cruzadas | Média | Alto | Seção 1.3, D-05 | P0-02, P1-05 |
| Estudo de um usuário degradando o de outro na mesma instância | Média | Médio | D-07 | P0-05 |
| Custo e latência fixos de 4 chamadas por pergunta | Alta | Médio | D-10, D-12, D-15 | P1-01, P1-02, P1-03 |
| Leigo abandona por jargão e perda de conversa | Alta | Médio | D-21 a D-25 | P1-07, P1-08 |
| Regressão silenciosa em `lib/analyst` sem CI | Média | Médio | D-38 | P0-06 |
| Promessa do README (feed de descobertas) sem entrega | Certa | Médio (portfólio) | D-04 | P2-01 |
