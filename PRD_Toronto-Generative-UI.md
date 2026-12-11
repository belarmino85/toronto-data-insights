# PRD — Toronto Generative UI

**Produto:** Interface generativa de consultas cruzadas sobre dados abertos de Toronto
**Repositório:** `belarmino85/toronto-data-insights` (privado)
**Fonte de dados:** `belarminodrive/toronto-infrastructure-lakehouse` (Hugging Face, público), publicado pelo repositório `toronto-infrastructure-lakehouse`
**Status:** v2.0 — revisão após validação dos dados reais e adoção do padrão "componente por ferramenta" de Generative UI
**Data:** 11 de dezembro de 2026
**Autor:** Renato (Mentor de Transição para Data Science)

---

## 0. O que mudou nesta revisão (v1.0 → v2.0)

| Tema | v1.0 | v2.0 | Motivo |
| :--- | :--- | :--- | :--- |
| Modelo de Generative UI | LLM gera SQL; um "router" escolhe o gráfico depois | **Cada ferramenta do agente tem um componente React com o mesmo nome**; o modelo escolhe a ferramenta, e a ferramenta devolve os dados que o componente desenha | Menos tokens, saída previsível e mais segura (o modelo não gera HTML nem escolhe colunas livremente nos casos comuns) |
| SQL livre | Caminho principal | **Plano B**: ferramenta `run_query` para perguntas fora das ferramentas prontas, com especificação de gráfico e autocorreção | Perguntas frequentes respondidas com consultas prontas e testadas |
| Segurança do SQL | Lista que só permite `SELECT` | **O banco impõe os limites**: conexão somente leitura, acesso externo desligado, tempo máximo, limite de linhas e de memória | Uma lista de comandos no prompt ou em regex não protege o banco |
| Interação com gráficos | Cada nova visão exige nova pergunta à LLM | **Drill-down sem LLM**: clicar num item do gráfico abre os registros por trás dele direto do banco | Resposta em milissegundos, custo zero de tokens |
| Camada semântica | `schema.yml` separado | **Comentários no próprio schema** (`COMMENT ON`), lidos pela ferramenta `describe_schema` | Uma única fonte de verdade; mudar o SQL muda o que o modelo sabe |
| Cruzamentos | JOIN "por GEO_ID" entre recapeamento e cortes | **Marts de cruzamento pré-calculados na ingestão** (junção espacial), consultados com JOIN simples | `road_resurfacing` não tem `geo_id`; `capital_projects` não tem localização (ver seção 9) |
| Ingestão | Cron fixo às 03:00 UTC | **Disparada pelo pipeline do lakehouse ao publicar** (`repository_dispatch`) + cron de segurança | O lakehouse publica às 03:47, 12:47 e 21:17 UTC; 03:00 carregava dados com quase 1 dia de atraso |
| Banco | Supabase, MotherDuck ou ClickHouse | **Custo zero confirmado: DuckDB (arquivo) ou MotherDuck Lite**, escolhido por ADR na Fase 1 (seção 8.1) | ClickHouse Cloud não tem plano gratuito permanente |
| Perguntas de exemplo | 3 de 7 impossíveis com os dados atuais | Reescritas e validadas contra as colunas reais (seção 10) | Ver seção 9 |
| Qualidade da IA | Não previsto | **Testes sem LLM, avaliação de modelos gratuitos e QA de conversas completas** | Modelos gratuitos variam muito na escolha de ferramentas |

Referência de arquitetura: projeto aberto "Steam Analyst" (Next.js + AI SDK + assistant-ui + OpenRouter + ClickHouse), apresentado no vídeo "Generative UI: O Futuro das Interfaces". O código-fonte está em `github.com/ErickWendel/clickhouse-steam-genui`. Este PRD adota os padrões daquele projeto e adapta o que depende de serviço pago ou de processo local (ver seção 8).

---

## 1. Visão Geral

O Toronto Generative UI é uma **plataforma de exploração de dados municipais** em que o usuário faz perguntas em português e recebe **componentes visuais interativos** (ranking, série temporal, mapa, KPIs, tabela) dentro do chat. Os componentes são predefinidos: o modelo de IA decide *qual* ferramenta chamar e com *quais parâmetros*; o componente correspondente desenha o resultado. Clicar num item de um gráfico abre os registros por trás dele sem nova chamada à IA.

Os dados vêm do lakehouse de Toronto já publicado no Hugging Face (camadas silver, gold e snapshots, atualizadas até 3 vezes por dia por GitHub Actions). Este projeto não reprocessa a fonte original: ele carrega as tabelas necessárias num banco analítico, calcula os cruzamentos entre fontes e expõe tudo ao agente.

Este projeto é o **Bloco 4** da suíte de Toronto e serve como vitrine de portfólio para posicionamento de Engenheiro Civil Sênior em transição para Data Science / Domain-Expert Data Scientist.

---

## 2. Objetivos

| Objetivo | Métrica de sucesso |
| :--- | :--- |
| Responder perguntas em português sobre os datasets de Toronto | ≥ 10 perguntas de referência (seção 10) respondidas corretamente, incluindo ≥ 3 com cruzamento de fontes |
| Escolher o componente visual certo | Avaliação automática (`eval`): modelo principal escolhe a ferramenta esperada em ≥ 85% das perguntas de referência |
| Exploração sem custo de IA | Drill-down em gráficos responde em < 500 ms, sem chamada à LLM |
| Ingestão automática | Base atualizada em até 2 h após cada publicação do lakehouse; 7 dias seguidos sem falha |
| Cruzamento entre fontes | Marts de cruzamento gerados a cada ingestão, com testes de cobertura (seção 9.3) |
| Custo zero de infraestrutura | Vercel Hobby + banco gratuito + Hugging Face + OpenRouter (modelos `:free`) |
| Projeto de portfólio | Repositório com PRD, roadmap, ADRs, testes e demo gravada |

---

## 3. Público-alvo

- Recrutadores e gestores de contratação em Data Science / Engenharia de Dados
- Avaliadores técnicos de vagas de Domain-Expert Data Scientist
- Profissionais de infraestrutura urbana (perguntas sobre obras, vias, pontes e licenças)

---

## 4. Escopo

### Dentro do escopo (v1)

- Banco analítico gratuito (decisão na seção 8.1) com as tabelas da seção 9
- Ingestão automática (GitHub Actions): lê Parquet do Hugging Face, transforma no banco (ELT) e calcula marts de cruzamento
- Schema autodocumentado (comentários de tabela e coluna em português, com chaves de JOIN)
- Chat em Next.js com assistant-ui e Vercel AI SDK, em português
- Ferramentas semânticas com componentes próprios (seção 5.2) e `run_query` como plano B
- Drill-down sem LLM (rota `/api/drilldown`)
- Mapa (MapLibre ou Leaflet) para vias, pontes, cortes de vala e alvarás
- Sugestões de próximos passos ao fim de cada resposta
- Lista de modelos gratuitos com fallback automático e seletor de modelo
- Testes sem LLM, avaliação de modelos (`eval`) e QA de conversas (`qa`)

### Fora do escopo (v1)

- Autenticação de usuários
- Escrita no banco ou no Hugging Face
- Multi-idioma (apenas pt-BR; a estrutura de i18n pode ficar preparada)
- Entrada por voz
- Modelos de Machine Learning treinados (apenas SQL analítico)
- Servidor MCP em produção (ver seção 8.2)

---

## 5. Requisitos Funcionais

### RF-01 — Pergunta em linguagem natural
O usuário digita uma pergunta em português e recebe, na mesma mensagem: um comentário curto, um ou mais componentes visuais e botões de próximos passos.

### RF-02 — Ferramentas semânticas com componente próprio
Cada ferramenta do agente tem: um schema de entrada (zod) com **enums fechados** para métricas, dimensões e filtros; uma consulta pronta e testada; e um componente React registrado com o mesmo nome. Entradas inválidas retornam mensagens de erro claras para o modelo se corrigir.

| Ferramenta | Pergunta típica | Componente |
| :--- | :--- | :--- |
| `rank_by` | "Quais concessionárias têm mais cortes de vala na Ward 10?" | Barras / barras horizontais |
| `trend_over_time` | "Evolução mensal de alvarás emitidos em 2026" | Linha / área |
| `show_on_map` | "Onde há cortes de vala na Exbury Rd?" | Mapa com camadas (pontos, linhas) |
| `kpi_summary` | "Quantos alvarás ativos e qual o custo total estimado na Ward 14?" | Cartões de KPI |
| `find_conflicts` | "Vias com recapeamento planejado que têm cortes de vala previstos no mesmo trecho" | Mapa + tabela de alertas |
| `bridge_status` | "Pontes em estado Poor e próxima inspeção" | Tabela + mapa |
| `describe_schema` | (uso interno do agente) | Nenhum / detalhes do schema |
| `run_query` | Qualquer pergunta fora das anteriores | Gráfico escolhido pelo modelo (spec da seção 5.3) |
| `suggest_next_steps` | (sempre a última ferramenta) | Botões de follow-up |

### RF-03 — SQL livre com especificação de gráfico (`run_query`)
Para perguntas fora das ferramentas prontas, o modelo escreve um único `SELECT` e informa como desenhá-lo: tipo (`bar`, `horizontal-bar`, `line`, `area`, `stacked-bar`, `pie`, `scatter`, `heatmap`, `kpi`, `map`, `table`), colunas de eixo e série, e como abrir o drill-down. Valores de apresentação inválidos caem num padrão (`table`) em vez de falhar. Se o banco devolver erro, a mensagem volta ao modelo, que corrige e tenta de novo, até 3 vezes por resposta.

### RF-04 — Schema autodocumentado
Toda tabela e coluna do banco tem comentário em português com significado, unidade, valores possíveis e chaves de JOIN. A ferramenta `describe_schema` lê esses comentários do catálogo do banco. Não há arquivo de schema separado para manter em sincronia com o prompt.

### RF-05 — Drill-down sem LLM
Clicar num item de um gráfico (uma ward, uma concessionária, um mês, uma ponte) chama `/api/drilldown`, que executa uma consulta pronta e abre um painel com os registros. Os cliques recentes são enviados como contexto na próxima pergunta ("e desses, quais...").

### RF-06 — Ingestão e cruzamentos automáticos
Ver seção 11. A ingestão carrega as tabelas da seção 9, aplica as regras de limpeza em SQL e recalcula os marts de cruzamento.

### RF-07 — Sugestões iniciais e próximos passos
A tela inicial mostra perguntas de exemplo, incluindo ≥ 3 de cruzamento. Toda resposta termina com 2–4 sugestões de próximos passos.

### RF-08 — Transparência
Cada componente gerado por `run_query` mostra o SQL executado, o número de linhas e o tempo da consulta (recolhível).

---

## 6. Requisitos Não-Funcionais

| Categoria | Requisito |
| :--- | :--- |
| Performance | Ferramentas prontas: consulta < 300 ms; resposta completa (com LLM) < 10 s no p50; drill-down < 500 ms |
| Segurança | Ver seção 7 |
| Custo | Zero: Vercel Hobby, banco gratuito, Hugging Face público, OpenRouter com modelos `:free` |
| Resiliência da IA | Lista ordenada de modelos gratuitos com fallback automático em erro 429 ou indisponibilidade |
| Atualização dos dados | Defasagem máxima de 2 h em relação à publicação do lakehouse; data da última atualização visível na interface |
| Manutenibilidade | Regras de limpeza e cruzamento em SQL versionado (ELT); schema e comentários no mesmo lugar |
| Testabilidade | `npm test` (camada de dados, guardrails, ferramentas, drill-down; sem LLM), `npm run eval`, `npm run qa` |
| Acessibilidade | Componentes com rótulos e tabela alternativa para cada gráfico (WCAG 2.2 AA) |

---

## 7. Segurança

O princípio do projeto de referência é mantido: **quem impõe os limites é o banco, não o prompt.**

| Controle | Implementação |
| :--- | :--- |
| Somente leitura | Conexão aberta em modo somente leitura (DuckDB `read_only`) ou usuário/token sem permissão de escrita |
| Sem acesso a arquivos e URLs | DuckDB: `enable_external_access = false` e `lock_configuration = true` antes de executar SQL do agente (impede `read_csv('http...')`, `COPY`, `ATTACH`) |
| Tempo máximo | 5 s por consulta (interrupção da consulta pelo cliente) |
| Limite de resultado | 10.000 linhas (consulta do agente envolvida em `SELECT * FROM (...) LIMIT 10000`) |
| Memória | `memory_limit` e `threads` definidos para a função serverless |
| Uma instrução por vez | Rejeitar SQL com mais de uma instrução |
| Origem das requisições | `/api/chat` e `/api/drilldown` recusam requisições de outra origem |
| Abuso e custo | Limite de requisições por IP; `maxSteps` do agente; botão de parar cancela LLM e consulta |
| Segredos | Chaves só em variáveis de ambiente da Vercel e secrets do GitHub; `.env.example` sem valores |
| Dados pessoais | `road_resurfacing` tem `contact_name` e `contact_email`: **não carregar essas colunas** |

---

## 8. Arquitetura

```
toronto-infrastructure-lakehouse (GitHub Actions, 3x/dia)
     │  publica Parquet no Hugging Face
     │  e dispara repository_dispatch ──────────────┐
     ▼                                              ▼
Hugging Face: belarminodrive/            toronto-data-insights
toronto-infrastructure-lakehouse         workflow "ingest" (+ cron de segurança)
     │  silver/*.parquet, gold/*.parquet         │
     └──────────────────────────────────────────►│ 1. carrega tabelas (ELT)
                                                 │ 2. limpeza em SQL
                                                 │ 3. marts de cruzamento (espacial)
                                                 │ 4. comentários do schema
                                                 │ 5. testes de dados
                                                 ▼
                                       Banco analítico (ADR-001)
                                                 │
            ┌────────────────────────────────────┴───────────────┐
            ▼                                                    ▼
  /api/chat (Next.js, Vercel)                          /api/drilldown
  AI SDK streamText + OpenRouter (:free, fallback)     consulta pronta, sem LLM
  ├─ rank_by, trend_over_time, show_on_map, ...  ──► consultas prontas
  ├─ describe_schema ──► comentários do catálogo
  └─ run_query ──► SQL livre com guardrails + autocorreção
            │
            ▼
  assistant-ui: resultado da ferramenta ──► componente React de mesmo nome
  clique no gráfico ──► /api/drilldown ──► painel de registros
```

### 8.1 ADR-001 — Banco analítico (decidir ao fim da Fase 1)

| Opção | Custo | Prós | Contras |
| :--- | :--- | :--- | :--- |
| **A. Arquivo DuckDB gerado pela Action e lido pela função da Vercel** (recomendada, sujeita a prova de conceito) | Zero | Sem serviço externo; extensão espacial completa; latência mínima; somente leitura por natureza | Tamanho do pacote da função (limite de 250 MB); novo deploy a cada ingestão (deploy hook); precisa de prova de conceito |
| **B. MotherDuck (plano Lite)** | Zero dentro de 10 GB e 10 horas de computação/mês | DuckDB gerenciado; lê `hf://` direto; mesmo SQL da opção A | Cota mensal de computação; controles de somente leitura a confirmar no plano gratuito |
| C. ClickHouse Cloud (igual ao vídeo) | Trial de 30 dias, depois pago | Perfis de usuário com limites nativos, desempenho, idêntico à referência | Viola o requisito de custo zero para um portfólio de longa duração |
| D. Supabase (Postgres + PostGIS) | Zero (500 MB) | Usuário somente leitura nativo, PostGIS | Banco transacional; agregações sobre 185 mil+ linhas mais lentas; projetos gratuitos pausam por inatividade |

**Decisão do responsável (11/12/2026):** manter custo zero. As opções C (ClickHouse Cloud) e qualquer outra paga estão descartadas; a escolha final fica entre A e B.

**Recomendação:** testar a opção A na Fase 1 (gerar o arquivo com as tabelas da seção 9 e medir tamanho e tempo de cold start na Vercel). Se o pacote não couber ou o cold start passar de 3 s, adotar a opção B. O SQL é o mesmo nas duas.

### 8.2 Adaptações em relação ao projeto de referência

| No projeto de referência | Aqui | Motivo |
| :--- | :--- | :--- |
| Servidor MCP do ClickHouse executado via `uvx` (processo local) | `run_query` chama o banco diretamente pelo cliente Node | Funções serverless da Vercel não executam processos stdio; o MCP fica como ferramenta de desenvolvimento para agentes de código |
| Usuário somente leitura com perfil de limites do ClickHouse | Configuração de sessão do DuckDB travada (seção 7) | Equivalente no banco escolhido |
| Materialized views e dicionários no ClickHouse | Marts calculados na ingestão | O banco é recriado a cada ingestão; não há inserções contínuas |
| Ingestão de um JSON do Kaggle | Leitura de Parquet do Hugging Face | Fonte já limpa e tipada pelo lakehouse |
| pt-BR, en, es e voz | Apenas pt-BR, sem voz | Foco no escopo do portfólio |

---

## 9. Fontes de Dados

Origem: `hf://datasets/belarminodrive/toronto-infrastructure-lakehouse/` (público, sem token). Contagens verificadas em 11/12/2026.

### 9.1 Tabelas carregadas

| Tabela (silver) | Linhas | Uso | Observações de qualidade |
| :--- | ---: | :--- | :--- |
| `building_permits_active` | 185.222 | Alvarás, custo estimado, construtoras, prazos | `est_const_cost` é texto com valores inválidos ("DO NOT UPDATE..."): converter para número e tratar inválidos como nulo. **Não há área nem ward**: ward vem de `address_points` |
| `utility_cut_permits` | 88.927 | Cortes de vala, concessionárias, prazos | `proposed_from_date` tem datas até o ano 9960: descartar datas acima de hoje + 5 anos. `client_name` tem variações por divisão: criar coluna `client_group` (Enbridge, Toronto Hydro, Toronto Water, Rogers, Bell...) |
| `road_resurfacing` | 1.588 | Recapeamento planejado | Sem `geo_id`; só geometria (GeoJSON MultiLineString) e `start_year` (2019–2027). Não há data mensal de execução. **Não carregar `contact_name` e `contact_email`** |
| `road_reconstruction` | — | Reconstrução viária | Mesmo formato de `road_resurfacing` |
| `road_restrictions` | — | Interdições ativas | Atualizada diariamente |
| `bridge_structures` | 1.829 | Pontes e condição estrutural | `condition` tem 27 variações: criar `condition_class` (Good, Fair, Poor, Closed, Unknown). Apenas cerca de 12 pontes estão em Poor |
| `capital_projects` | 46 | Contexto de macro-obras | **Sem localização**: uso apenas textual (tipo de obra, divisão, ano, faixa de valor) |
| `address_points` | — | Georreferência de alvarás e cortes; ward | `address_point_id` casa com `geo_id` de 94% dos alvarás e 65% dos cortes |
| `intersection_file` | — | Georreferência de cortes em interseções | `intersection_id` casa com `geo_id` de 34% dos cortes |
| `toronto_centreline` | 64.370 | Trechos de via (geometria, nome) | Base para a junção espacial com recapeamento |
| `sewer_trunk` | — | Interceptores de esgoto | Contexto para pontes e obras de saneamento |

Marts gold já publicados e reaproveitáveis: `mart_dig_once`, `mart_permit_audit`, `mart_bridge_preservation`.

### 9.2 Chaves de ligação

| De | Para | Chave | Cobertura |
| :--- | :--- | :--- | :--- |
| `building_permits_active.geo_id` | `address_points.address_point_id` | igualdade | 94% |
| `utility_cut_permits.geo_id` | `address_points.address_point_id` ou `intersection_file.intersection_id` | igualdade (uma ou outra) | ~99% (65% + 34%) |
| `address_points` | `toronto_centreline` | `centreline_id` | a medir |
| `road_resurfacing` | `utility_cut_permits` (georreferenciado) | proximidade espacial (ex: 15 m da linha) | a medir |
| `bridge_structures` | `sewer_trunk`, `road_reconstruction` | proximidade espacial | a medir |

Observação: `geo_id` **não** corresponde a `centreline_id` (0% de correspondência). Essa era a premissa do PRD v1.

### 9.3 Marts de cruzamento (calculados na ingestão)

| Mart | Conteúdo | Teste de qualidade |
| :--- | :--- | :--- |
| `permits_geo` | Alvarás + coordenadas + ward + custo numérico | ≥ 90% com coordenadas |
| `cuts_geo` | Cortes + coordenadas + ward + `client_group` + datas válidas | ≥ 95% com coordenadas |
| `resurfacing_cut_conflicts` | Trecho de recapeamento × cortes a até N m, com sobreposição de datas | Não vazio; distância máxima respeitada |
| `bridges_context` | Pontes + `condition_class` + obras viárias e interceptores próximos | 1.829 linhas |

---

## 10. Perguntas de Referência (validadas contra as colunas reais)

Usadas na tela inicial, no `eval` e no `qa`.

| # | Pergunta | Fontes | Ferramenta esperada | Componente |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Quais concessionárias têm mais cortes de vala na Ward 10? | `cuts_geo` | `rank_by` | Barras |
| 2 | Qual o custo total estimado dos alvarás emitidos em 2026, por ward? | `permits_geo` | `rank_by` | Barras + KPI |
| 3 | Evolução mensal de alvarás emitidos desde 2024 | `building_permits_active` | `trend_over_time` | Linha |
| 4 | Onde há cortes de vala programados na Exbury Rd? | `cuts_geo` | `show_on_map` | Mapa |
| 5 | Quantos trechos de recapeamento estão planejados por ano de início? | `road_resurfacing` | `trend_over_time` | Barras |
| 6 | Quais pontes estão em estado Poor e quando é a próxima inspeção? | `bridges_context` | `bridge_status` | Tabela + mapa |
| 7 | Quais construtoras têm mais alvarás de demolição? | `building_permits_active` | `rank_by` | Barras |
| 8 | **Cruzamento:** quais vias com recapeamento planejado para 2026–2027 têm cortes da Enbridge previstos no mesmo trecho? | `resurfacing_cut_conflicts` | `find_conflicts` | Mapa + tabela de alertas |
| 9 | **Cruzamento:** quais wards concentram mais alvarás e mais cortes de vala ao mesmo tempo? | `permits_geo` × `cuts_geo` | `run_query` | Dispersão ou barras agrupadas |
| 10 | **Cruzamento:** quais pontes em estado Poor ficam perto de interceptores de esgoto ou de obras de reconstrução viária? | `bridges_context` | `find_conflicts` | Mapa + tabela |
| 11 | **Cruzamento:** quais vias de recapeamento ativo estão com interdição hoje? | `road_resurfacing` × `road_restrictions` | `run_query` | Mapa + tabela |

Perguntas do PRD v1 removidas ou reescritas:
- "Custo médio por m² na Ward 14": não há coluna de área. Substituída pela #2.
- "Evolução de recapeamento por mês em 2025": não há data mensal. Substituída pela #5.
- "Pontes Poor perto de macro-obras de saneamento": `capital_projects` não tem localização. Substituída pela #10.

---

## 11. Ingestão e Manutenção Automática

| Item | Gatilho | Descrição |
| :--- | :--- | :--- |
| Ingestão | `repository_dispatch` enviado pelo lakehouse após publicar + cron de segurança `23 14 * * *` (UTC) + execução manual | Lê os Parquet do HF, recria as tabelas, aplica limpeza, calcula marts, grava comentários |
| Pular quando não há mudança | Cada execução | Comparar o `status.json` do HF com o da última ingestão; sem mudança, terminar em segundos |
| Testes de dados | Cada execução | Contagens mínimas, cobertura de georreferência, datas válidas, marts não vazios; falha não publica a nova base |
| Publicação | Após testes | Opção A: novo arquivo DuckDB + deploy hook da Vercel. Opção B: troca atômica das tabelas no MotherDuck |
| Falha | Cada execução | Abrir ou atualizar uma issue "Ingestão falhou" no repositório |
| Frescor na interface | Contínuo | Rodapé com data da última atualização de cada fonte |

O envio do `repository_dispatch` exige uma alteração no workflow `daily_pipeline.yml` do repositório `toronto-infrastructure-lakehouse` (passo final com token de escopo mínimo).

---

## 12. Riscos e Mitigações

| Risco | Impacto | Mitigação |
| :--- | :--- | :--- |
| Modelo gratuito escolhe a ferramenta errada ou some do OpenRouter | Respostas ruins | `eval` para escolher e reordenar modelos; fallback automático; enums fechados nas ferramentas |
| Limite de requisições dos modelos gratuitos (429) | Erros intermitentes | Fallback para o próximo modelo; mensagem clara; limite por IP |
| SQL do agente lento ou perigoso | Indisponibilidade | Limites impostos pelo banco (seção 7) |
| Pacote da função grande demais (opção A) | Deploy falha | Prova de conceito na Fase 1; fallback para MotherDuck |
| Junção espacial gera falsos positivos | Alertas errados | Distância e janela de datas configuráveis; mostrar distância no alerta; validar amostra manualmente |
| Mudança de schema no lakehouse | Ingestão quebra | Testes de contrato (colunas esperadas) antes de carregar |
| Lakehouse parado | Dados defasados | Rodapé de frescor; cron de segurança; issue automática |

---

## 13. Critérios de Aceite (MVP)

- [ ] ADR-001 decidido e registrado, com medição de tamanho e cold start
- [ ] Ingestão automática disparada pelo lakehouse e pelo cron de segurança, com testes de dados
- [ ] Marts `permits_geo`, `cuts_geo`, `resurfacing_cut_conflicts` e `bridges_context` gerados e testados
- [ ] Schema com comentários em português; `describe_schema` funcionando
- [ ] Ferramentas `rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`, `find_conflicts`, `run_query` e `suggest_next_steps` com componentes
- [ ] Drill-down sem LLM em barras, linhas e mapa
- [ ] Guardrails da seção 7 cobertos por testes automatizados
- [ ] As 11 perguntas de referência funcionam; `eval` ≥ 85% no modelo principal
- [ ] Deploy na Vercel com URL funcional
- [ ] README com perguntas de exemplo, link para o dataset no HF e rotina de ingestão
