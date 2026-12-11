# Roadmap — Toronto Generative UI

**Produto:** Interface generativa de consultas cruzadas sobre dados abertos de Toronto
**Repositório:** `belarmino85/toronto-data-insights` (privado)
**Duração total:** 8 semanas (part-time, ~6–10 h/semana)
**Versão:** 2.0 — alinhado ao PRD v2.0 (padrão "componente por ferramenta", drill-down sem LLM, cruzamentos pré-calculados)
**Data:** 11 de dezembro de 2026

---

## O que mudou em relação à v1.1

- A Fase 1 começa por uma **prova de conceito do banco** (ADR-001) em vez de escolher o provedor de antemão.
- Os **cruzamentos entre fontes** saem da Fase 5 e entram na ingestão (Fase 2), porque dependem de junção espacial e de limpeza que precisam existir antes do chat.
- O "router de visualização" foi substituído por **ferramentas com componente próprio** (Fase 3) e por `run_query` com especificação de gráfico (Fase 4).
- Entram **drill-down sem LLM**, **avaliação de modelos gratuitos** e **QA de conversas** (Fases 4 e 5).
- A antiga Fase 7 ("revisão com `belarmino85`") foi removida: `belarmino85` é o dono do repositório. A semana passa a ser de segurança, desempenho e acessibilidade.
- O desenvolvimento é feito com agentes de código: o repositório ganha um `AGENTS.md`/`CLAUDE.md` com contexto, comandos e regras desde a Fase 1.

---

## Visão Geral das Fases

| Fase | Semana | Foco | Entregável principal |
| :--- | :--- | :--- | :--- |
| **Fase 1** | 1 | Fundação + prova de conceito do banco | ADR-001 decidido; esqueleto Next.js + assistant-ui na Vercel |
| **Fase 2** | 2 | Ingestão ELT + marts de cruzamento | Workflow `ingest` carregando 11 tabelas e 4 marts testados |
| **Fase 3** | 3 | Agente + ferramentas semânticas | `rank_by`, `trend_over_time`, `kpi_summary` com componentes |
| **Fase 4** | 4 | Mapa, cruzamentos, SQL livre e drill-down | `show_on_map`, `find_conflicts`, `run_query`, `/api/drilldown` |
| **Fase 5** | 5 | Qualidade da IA | `npm test`, `npm run eval`, `npm run qa`; 11 perguntas de referência passando |
| **Fase 6** | 6 | Segurança, desempenho e acessibilidade | Guardrails testados; metas de latência medidas; WCAG 2.2 AA |
| **Fase 7** | 7 | Automação ponta a ponta e documentação | Disparo pelo lakehouse; README, ADRs e diagrama finais |
| **Fase 8** | 8 | Demo e portfólio | Vídeo de 2–3 min; vínculo com o portfólio e LinkedIn |

---

## Detalhamento por Semana

### Fase 1 — Semana 1: Fundação e Prova de Conceito do Banco

**Objetivo:** Decidir o banco com números reais e colocar o esqueleto do app no ar.

**Tarefas:**
- Estruturar o repositório: `app/`, `components/tools/`, `lib/tools/`, `lib/queries/`, `db/` (SQL versionado), `ingestion/`, `docs/adr/`, `tests/`
- Criar `AGENTS.md`/`CLAUDE.md` com objetivo, comandos, convenções e a regra "o banco impõe os limites"
- Next.js (App Router) + TypeScript + Tailwind + shadcn/ui + assistant-ui + AI SDK
- `.env.example` (`OPENROUTER_API_KEY`, variáveis do banco) e validação das variáveis na inicialização
- **Prova de conceito da opção A (ADR-001):** script que gera um arquivo DuckDB com as tabelas da seção 9 do PRD, lendo `hf://datasets/belarminodrive/toronto-infrastructure-lakehouse/...`; medir tamanho do arquivo, tamanho do pacote da função e tempo de cold start numa rota de teste na Vercel
- Se a opção A falhar nos limites (pacote > 250 MB ou cold start > 3 s), repetir a medição com MotherDuck (opção B)
- Registrar a decisão em `docs/adr/001-banco-analitico.md`
- Primeiro deploy na Vercel (página vazia + rota de saúde que consulta o banco)

**Critério de saída:** ADR-001 commitado com as medições; rota de saúde na Vercel respondendo com a contagem de linhas de uma tabela.

---

### Fase 2 — Semana 2: Ingestão ELT e Marts de Cruzamento

**Objetivo:** Ter a base limpa, georreferenciada e cruzada, atualizada sem intervenção.

**Tarefas:**
- `db/001_tables.sql`: carga das tabelas silver (sem `contact_name` e `contact_email` de `road_resurfacing`)
- `db/002_clean.sql`: `est_const_cost` numérico; datas de corte válidas; `client_group`; `condition_class` das pontes
- `db/003_geo.sql`: `permits_geo` e `cuts_geo` (ligação por `address_point_id` e `intersection_id`, ward a partir de `address_points`)
- `db/004_conflicts.sql`: `resurfacing_cut_conflicts` e `bridges_context` com extensão espacial (distância configurável)
- `db/005_comments.sql`: comentário em português em toda tabela e coluna, com chaves de JOIN
- Testes de dados (contagens mínimas, cobertura de georreferência ≥ 90%/95%, marts não vazios, contrato de colunas)
- Workflow `.github/workflows/ingest.yml`: `repository_dispatch` + cron de segurança `23 14 * * *` + `workflow_dispatch`; pula quando o `status.json` do HF não mudou; abre issue em caso de falha
- Publicação conforme ADR-001 (deploy hook da Vercel ou troca atômica no MotherDuck)

**Critério de saída:** Execução manual do workflow gera a base completa, passa nos testes e publica; segunda execução sem mudanças termina em segundos.

---

### Fase 3 — Semana 3: Agente e Ferramentas Semânticas

**Objetivo:** Responder às perguntas mais comuns com consultas prontas e componentes próprios.

**Tarefas:**
- `/api/chat` com `streamText`, lista de modelos `:free` do OpenRouter com fallback e seletor de modelo
- Prompt de sistema em PT-BR (versionado em `prompts/v1/`), curto, apontando para `describe_schema`
- Ferramentas com schema zod e enums fechados, consulta pronta e componente de mesmo nome:
  - `rank_by` (barras / barras horizontais)
  - `trend_over_time` (linha / área)
  - `kpi_summary` (cartões)
  - `describe_schema` (lê os comentários do catálogo)
  - `suggest_next_steps` (botões; sempre a última ferramenta)
- Condição de parada: limite de passos ou resposta concluída com sugestões
- Tela inicial com as perguntas de referência

**Critério de saída:** Perguntas #1, #2, #3, #5 e #7 do PRD respondem com o componente certo no modelo principal.

---

### Fase 4 — Semana 4: Mapa, Cruzamentos, SQL Livre e Drill-down

**Objetivo:** Cobrir geografia, cruzamentos e perguntas abertas, e permitir explorar sem nova chamada à IA.

**Tarefas:**
- `show_on_map` com MapLibre (ou Leaflet): camadas de pontos (cortes, alvarás, pontes) e linhas (recapeamento, reconstrução)
- `find_conflicts` sobre `resurfacing_cut_conflicts` e `bridges_context` (mapa + tabela de alertas com distância e datas)
- `bridge_status` (tabela + mapa)
- `run_query`: um único `SELECT`, especificação de gráfico (tipo, eixos, série, drill-down), fallback para `table`, autocorreção até 3 tentativas, SQL visível
- `/api/drilldown`: consultas prontas por ward, concessionária, mês, construtora, ponte e trecho; painel lateral com os registros
- Cliques recentes enviados como contexto na próxima pergunta

**Critério de saída:** As 11 perguntas de referência produzem resposta; drill-down abre em < 500 ms sem chamada à LLM.

---

### Fase 5 — Semana 5: Qualidade da IA

**Objetivo:** Medir e garantir a qualidade das respostas com modelos gratuitos.

**Tarefas:**
- `npm test`: camada de dados, ferramentas, drill-down e guardrails contra a base real, sem LLM
- `npm run eval`: envia as perguntas de referência a cada modelo gratuito e confere a ferramenta escolhida; ordena `config.llm.models` pelo resultado
- `npm run qa`: conversas completas (pergunta inicial + follow-ups), reportando ferramentas usadas, entradas inválidas e falhas de SQL
- Ajustar descrições das ferramentas, enums e comentários do schema onde o modelo erra
- Rodar `npm test` no CI a cada push

**Critério de saída:** `eval` ≥ 85% de acerto de ferramenta no modelo principal; `qa` sem falhas não tratadas nas 11 perguntas.

---

### Fase 6 — Semana 6: Segurança, Desempenho e Acessibilidade

**Objetivo:** Garantir que o app aguenta uso público e é acessível.

**Tarefas:**
- Guardrails do PRD (seção 7) com testes: somente leitura, acesso externo desligado e travado, 5 s, 10.000 linhas, uma instrução, origem, limite por IP
- Testes negativos com SQL malicioso sintético (`COPY`, `ATTACH`, `read_csv('http...')`, `INSTALL`, múltiplas instruções)
- Medir latências (p50/p95) de ferramentas prontas, `run_query`, drill-down e cold start; comparar com as metas do PRD
- Tabela alternativa e rótulos acessíveis em todos os gráficos; navegação por teclado; contraste (WCAG 2.2 AA)
- Rodapé com a data da última atualização de cada fonte

**Critério de saída:** Todos os testes de guardrail passam; metas de latência atingidas ou desvios registrados; checagem de acessibilidade sem erros críticos.

---

### Fase 7 — Semana 7: Automação Ponta a Ponta e Documentação

**Objetivo:** Deixar o sistema rodando sozinho e o repositório autoexplicativo.

**Tarefas:**
- No repositório `toronto-infrastructure-lakehouse`: passo final no `daily_pipeline.yml` que envia `repository_dispatch` para este repositório após publicar (token de escopo mínimo em secret)
- Acompanhar 7 dias de ingestão sem falha
- README final: o que faz, diagrama, perguntas de exemplo, link do dataset no HF, rotina de ingestão, como rodar localmente, scripts de teste
- `docs/`: PRD, roadmap, ADRs (banco, padrão de ferramentas, junção espacial) e notas de modelagem dos dados
- `.gitignore` revisado (`.env`, arquivos DuckDB locais, `node_modules`)

**Critério de saída:** 7 dias de ingestão automática sem falha; documentação completa.

---

### Fase 8 — Semana 8: Demo e Portfólio

**Objetivo:** Deixar o projeto pronto para entrevistas e LinkedIn.

**Tarefas:**
- Correções finais e polimento visual
- Gravar vídeo de 2–3 min: pergunta → componente, um cruzamento no mapa, um drill-down sem LLM e o SQL visível
- GIF curto da demo no README
- Adicionar o projeto ao `transicao-carreira-data-science/README.md`
- Atualizar o LinkedIn com o projeto em destaque
- Decidir a visibilidade do repositório (manter privado ou tornar público)

**Critério de saída:** Projeto finalizado, documentado e vinculado ao portfólio.

---

## Riscos do Cronograma

| Risco | Probabilidade | Impacto | Mitigação |
| :--- | :--- | :--- | :--- |
| Opção A do banco não cabe na Vercel | Média | Médio | Prova de conceito na Fase 1; MotherDuck como alternativa com o mesmo SQL |
| Junção espacial mais trabalhosa que o previsto | Média | Alto | Começar por `cuts_geo` × recapeamento, que é o cruzamento principal; os demais podem ir para v1.1 |
| Modelos gratuitos instáveis ou retirados | Alta | Médio | Fallback automático; `eval` reexecutado quando a lista mudar |
| Limites do plano gratuito (Vercel, MotherDuck, OpenRouter) | Baixa | Médio | Limite por IP; cache das ferramentas prontas; monitorar uso |
| Mudança de schema no lakehouse | Baixa | Alto | Testes de contrato na ingestão; os dois repositórios são do mesmo dono |

---

## Critério de Conclusão

O projeto está concluído quando:
1. A ingestão roda sozinha, disparada pelo lakehouse, há 7 dias sem falha.
2. O banco escolhido no ADR-001 contém as tabelas e os marts de cruzamento, com comentários em português.
3. O app está na Vercel e responde às 11 perguntas de referência com o componente correto.
4. O drill-down funciona sem chamada à LLM.
5. Os guardrails de segurança estão cobertos por testes automatizados.
6. O README documenta exemplos, o link do dataset no Hugging Face e a rotina de ingestão.
7. O projeto está vinculado ao portfólio `transicao-carreira-data-science`.
