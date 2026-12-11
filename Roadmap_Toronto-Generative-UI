# Roadmap — Toronto Generative UI

**Produto:** Interface generativa de consultas cruzadas sobre dados abertos de Toronto  
**Repositório:** `toronto-generative-ui` (privado)  
**Duração total:** 8 semanas (part-time, ~6–10 h/semana)  
**Versão:** 1.1 — Plataforma de cruzamento de fontes  
**Data:** 11 de dezembro de 2026

---

## Visão Geral das Fases

| Fase | Semana | Foco | Entregável principal |
| :--- | :--- | :--- | :--- |
| **Fase 1** | 1 | Estrutura do repositório + banco na nuvem + semantic layer | Repositório no GitHub + banco provisionado + schema mapeado |
| **Fase 2** | 2 | Ingestão automática diária (GitHub Actions) | Pipeline 1x/dia, 03:00 UTC, carregando dados do HF no banco |
| **Fase 3** | 3 | Chat + geração de SQL via LLM | Pergunta em português → SQL → resultado do banco |
| **Fase 4** | 4 | Router de visualização | Tabela, gráfico de barras e mapa renderizados dinamicamente |
| **Fase 5** | 5 | Testes com dados reais e cruzamentos | Validação nos 5 datasets; JOIN entre fontes funcionando |
| **Fase 6** | 6 | Deploy e documentação | Deploy na Vercel + PRD + roadmap + exemplos prontos |
| **Fase 7** | 7 | Revisão com `belarmino85` | Acesso de leitura concedido; feedback incorporado |
| **Fase 8** | 8 | Ajustes finais e portfólio | Repositório pronto para apresentação em entrevistas |

---

## Detalhamento por Semana

### Fase 1 — Semana 1: Fundação, Banco e Semantic Layer

**Objetivo:** Colocar o repositório no ar, provisionar o banco na nuvem e definir o mapeamento semântico em português.

**Tarefas:**
- Criar repositório privado `toronto-generative-ui` no GitHub (org/master-dev0000 ou pessoal)
- Adicionar `belarmino85` como colaborador com permissão de leitura (*read*)
- Estruturar pastas: `src/app`, `src/lib`, `src/components`, `docs`, `ingestion`
- Configurar Next.js + TypeScript + Tailwind
- Provisionar banco na nuvem (Supabase free tier ou MotherDuck free)
- Criar arquivo `semantic_layer/schema.yml` mapeando tabelas e colunas dos 5 datasets para português (sinônimos, tipos, descrições de negócio)
- Carregar os 5 datasets iniciais no banco (manual ou script único)
- Commit inicial com README básico

**Critério de saída:** Banco na nuvem acessível com as 5 tabelas populadas; `semantic_layer/schema.yml` commitado; `npm run dev` roda localmente.

---

### Fase 2 — Semana 2: Ingestão Automática Diária

**Objetivo:** Automatizar a atualização dos dados sem intervenção manual.

**Tarefas:**
- Criar workflow do GitHub Actions (`.github/workflows/daily_ingestion.yml`)
- Agendamento: `cron: '0 3 * * *'` (03:00 UTC, horário de baixa demanda)
- Script de ingestão: baixa Parquet/CSV do Hugging Face → faz upsert no banco na nuvem
- Tratamento de erro: log claro no GitHub Actions; não derruba o pipeline se um dataset falhar
- Testar a execução manual do workflow (workflow_dispatch) para validar o fluxo
- Documentar no README como a ingestão funciona e onde consultar os logs

**Critério de saída:** Workflow executa com sucesso e os dados no banco são atualizados a partir do Hugging Face.

---

### Fase 3 — Semana 3: Chat + Geração de SQL via LLM

**Objetivo:** O usuário digita uma pergunta em português e o sistema gera um SQL válido usando a semantic layer.

**Tarefas:**
- Criar conta e obter chave gratuita na OpenRouter
- Escrever prompt sistema em PT-BR que inclua o conteúdo do `semantic_layer/schema.yml`
- Implementar API route `/api/query` que recebe a pergunta, consulta a semantic layer e retorna SQL gerado pelo LLM
- Validar que o SQL gerado contenha apenas comandos `SELECT` (segurança)
- Executar o SQL contra o banco na nuvem (incluindo suporte a JOIN entre tabelas)
- Exibir o resultado bruto (JSON/tabela) no frontend

**Critério de saída:** Pergunta *"Quantos cortes de vala existem na Ward 10?"* retorna um número correto via SQL gerado automaticamente.

---

### Fase 4 — Semana 4: Router de Visualização Generativa

**Objetivo:** O frontend decide qual componente renderizar com base na intenção da pergunta.

**Tarefas:**
- Implementar classificador de intenção (via LLM ou regras simples): tabela, barras, linha, mapa, KPI
- Integrar Recharts para gráficos de barras e linha
- Integrar Leaflet (ou Mapbox GL) para mapas geoespaciais (vias, pontes, cortes)
- Criar componentes genéricos: `<DataTable />`, `<BarChart />`, `<LineChart />`, `<MapView />`, `<KPICards />`
- Conectar output do SQL aos componentes correspondentes
- Adicionar exibição do SQL gerado (transparência para avaliadores técnicos)

**Critério de saída:** Pelo menos 3 tipos diferentes de componente renderizam corretamente a partir de perguntas distintas.

---

### Fase 5 — Semana 5: Validação com Dados Reais e Cruzamentos

**Objetivo:** Confirmar que o sistema funciona com os 5 datasets reais e permite JOIN entre fontes.

**Tarefas:**
- Testar consultas em `building_permits_active` (195k linhas): custo/m², lead time, construtoras
- Testar consultas em `utility_cut_permits` (97k linhas): cortes por concessionária, por ward
- Testar consultas geoespaciais em `road_resurfacing` e `bridge_structures`: mapas com geometrias
- Testar `capital_projects` (47 linhas): contexto macro, interseção com outras camadas
- Testar pelo menos 2 consultas de cruzamento (JOIN):
  - `road_resurfacing` × `utility_cut_permits` (vias com recapeamento e cortes de vala)
  - `bridge_structures` × `capital_projects` (pontes próximas a macro-obras)
- Ajustar prompts e schema se o LLM errar nomes de colunas
- Medir tempo de resposta em cada dataset

**Critério de saída:** Todas as consultas de exemplo funcionam com dados reais; consultas de JOIN entre fontes executam com sucesso; tempo de resposta aceitável (< 10 s primeira consulta, < 2 s cache).

---

### Fase 6 — Semana 6: Deploy e Documentação

**Objetivo:** Publicar na Vercel e deixar o repositório pronto para portfólio.

**Tarefas:**
- Conectar repositório GitHub à Vercel
- Configurar variáveis de ambiente (chave OpenRouter, URL do banco, credenciais do banco)
- Escrever README completo: o que faz, como usar, exemplos de perguntas (incluindo cruzamentos), link para datasets no HF, stack, roadmap, rotina de ingestão
- Copiar PRD e ROADMAP para a pasta `docs/`
- Adicionar `.gitignore` adequado (não commitar `.env`, `node_modules`, etc.)
- Fazer deploy de produção na Vercel

**Critério de saída:** URL pública da Vercel acessível e funcional; repositório com documentação completa.

---

### Fase 7 — Semana 7: Revisão com `belarmino85`

**Objetivo:** Conceder acesso de leitura e incorporar feedback.

**Tarefas:**
- Verificar se `belarmino85` foi adicionado como colaborador com leitura (*read*) no GitHub
- Enviar link do repositório e da aplicação Vercel
- Coletar feedback sobre usabilidade, clareza do README e alinhamento com objetivos de portfólio
- Ajustar pequenos itens com base no feedback

**Critério de saída:** `belarmino85` consegue visualizar o repositório e a aplicação; feedback registrado e aplicado quando relevante.

---

### Fase 8 — Semana 8: Ajustes Finais e Portfólio

**Objetivo:** Deixar o projeto pronto para apresentação em entrevistas e LinkedIn.

**Tarefas:**
- Correções finais de bugs e polimento visual
- Gravar vídeo curto (2–3 min) demonstrando: pergunta → componente visual, incluindo ao menos 1 cruzamento entre fontes
- Adicionar link do projeto no `transicao-carreira-data-science/README.md` (vitrine)
- Atualizar LinkedIn com o repositório como projeto em destaque
- Arquivar PRD, roadmap e semantic layer como parte da documentação técnica

**Critério de saída:** Projeto finalizado, documentado e vinculado ao portfólio de transição de carreira.

---

## Riscos do Cronograma

| Risco | Probabilidade | Impacto | Mitigação |
| :--- | :--- | :--- | :--- |
| LLM gera SQL com nomes de coluna errados | Média | Alto | Semantic layer documentada no prompt; permitir correção visual via UI |
| Falha na ingestão diária do GitHub Actions | Baixa | Médio | Logs detalhados; retry na próxima execução; notificação via issue se falhar repetidamente |
| Banco na nuvem free tier atinge limite | Baixa | Médio | Escolher provedor com limites generosos para portfólio; monitorar uso |
| Acesso de `belarmino85` não configurado corretamente | Baixa | Médio | Verificar convite aceito até a Fase 7 |

---

## Critério de Conclusão

O projeto está concluído quando:
1. O repositório privado está no GitHub com leitura para `belarmino85`.
2. O banco na nuvem está provisionado com os 5 datasets carregados.
3. O GitHub Actions executa ingestão automática 1x/dia, 03:00 UTC, sem intervenção manual.
4. A aplicação está deployada na Vercel e acessível via URL.
5. O usuário pode fazer pelo menos 5 perguntas distintas e receber componentes visuais corretos, incluindo ao menos 1 consulta de cruzamento entre fontes.
6. O README documenta exemplos prontos, o link para os datasets no Hugging Face e a rotina de ingestão automática.
7. O projeto está vinculado ao portfólio `transicao-carreira-data-science`.

---


