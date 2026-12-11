# PRD — Toronto Generative UI

**Produto:** Interface generativa de consultas cruzadas sobre dados abertos de Toronto  
**Repositório:** `toronto-generative-ui` (privado)  
**Acesso:** Leitura para `belarmino85`  
**Status:** v1.0 — Plataforma de cruzamento de fontes  
**Data:** 11 de dezembro de 2026  
**Autor:** Renato (Mentor de Transição para Data Science)

---

## 1. Visão Geral

O Toronto Generative UI é uma **plataforma de exploração de dados municipais** que permite cruzar informações de diferentes fontes diretamente por meio de uma interface de chat em linguagem natural. O usuário digita uma pergunta em português e o sistema responde com um componente visual dinâmico (tabela, gráfico de barras, gráfico de linha, mapa ou KPI cards), gerado a partir de consultas SQL executadas sobre um banco de dados na nuvem.

Ao contrário de consumir arquivos soltos do Hugging Face, este projeto adota uma **plataforma de dados leve**: os 5 datasets da Suíte Municipal de Toronto são ingeridos automaticamente (1 vez por dia, horário de baixa demanda) do Hugging Face para um banco na nuvem, onde ficam indexados e prontos para cruzamentos via JOIN. Uma camada semântica mapeia as colunas para português, permitindo que o LLM gere SQL confiável sem expor a complexidade física do banco ao usuário.

Este projeto é o **Bloco 4** da suíte de Toronto e serve como vitrine de portfólio para posicionamento de Engenheiro Civil Sênior em transição para Data Science / Domain-Expert Data Scientist.

---

## 2. Objetivos

| Objetivo | Métrica de sucesso |
| :--- | :--- |
| Permitir consultas em linguagem natural sobre múltiplos datasets de Toronto | Usuário consegue fazer ≥ 5 perguntas distintas envolvendo cruzamento de fontes |
| Renderizar componentes visuais dinâmicos conforme a intenção | Router de visualização acerta o componente em ≥ 80% dos casos |
| Ingestão automática dos dados sem intervenção manual | Pipeline roda 1x/dia, horário de baixa demanda, sem falhas por 7 dias consecutivos |
| Cruzamento de dados entre fontes via JOIN no banco | Consulta que une `utility_cut_permits` e `road_resurfacing` executa com sucesso |
| Rodar sem infraestrutura própria na máquina do usuário | Zero instalação local; deploy em cloud free-tier |
| Entregar um projeto de portfólio com stack de engenharia de dados | Repositório com PRD, roadmap, banco documentado e código funcional |

---

## 3. Público-alvo

- Recrutadores e gestores de contratação em Data Science / Engenharia de Dados
- Avaliadores técnicos de vagas de Domain-Expert Data Scientist
- Colaborador `belarmino85` (leitura e acompanhamento)

---

## 4. Escopo

### Dentro do escopo (v1)

- Banco de dados na nuvem (Supabase, MotherDuck ou ClickHouse Cloud free tier)
- Ingestão automática diária via GitHub Actions: lê Parquet/CSV do Hugging Face e faz upsert no banco
- Semantic layer: arquivo de configuração mapeando tabelas e colunas para português (sinônimos, tipos, descrições de negócio)
- Chat Next.js com input de texto em português
- Geração de SQL DuckDB/Postgres via LLM (OpenRouter, modelos gratuitos) usando a semantic layer
- Execução de SQL contra o banco na nuvem, incluindo JOIN entre datasets
- Router de visualização: tabela, gráfico de barras, gráfico de linha, mapa (Leaflet/Mapbox), KPI cards
- Cache de consultas recentes
- README com exemplos de perguntas, incluindo perguntas de cruzamento entre fontes

### Fora do escopo (v1)

- Autenticação de usuários
- Gravação de dados de volta no banco ou no Hugging Face
- Multi-tenancy ou trabalho colaborativo em tempo real
- Modelos de Machine Learning treinados (apenas SQL analítico)
- Deploy self-hosted fora da Vercel

---

## 5. Requisitos Funcionais

### RF-01 — Consulta em linguagem natural
O usuário digita uma pergunta em português (ex: *"Quais vias com recapeamento planejado têm cortes de vala da Enbridge nos próximos 12 meses?"*) e recebe uma resposta estruturada.

### RF-02 — Camada semântica
O sistema consulta um mapeamento de schema em português para traduzir nomes técnicos de colunas (ex: `EST_CONST_COST` → `custo_estimado_obra`) antes de gerar o SQL.

### RF-03 — Geração de SQL com suporte a JOIN
O LLM gera SQL compatível com o banco, podendo unir tabelas diferentes (ex: `building_permits_active` × `utility_cut_permits` por `GEO_ID` ou proximidade geográfica).

### RF-04 — Ingestão automática diária
GitHub Actions executa 1 vez por dia, em horário de baixa demanda (ex: 03:00 UTC), baixando os arquivos atualizados do Hugging Face e fazendo upsert no banco na nuvem. Sem intervenção manual.

### RF-05 — Router de visualização
Conforme a intenção detectada, o frontend renderiza:
- Tabela: listagens detalhadas, rankings, exceções
- Gráfico de barras: comparações categóricas (top N, por bairro, por tipo)
- Gráfico de linha: séries temporais (evolução mensal, lead time médio)
- Mapa: dados geoespaciais (vias, pontes, cortes de vala)
- KPI cards: métricas resumidas (custo total, quantidade de registros, média)

### RF-06 — Exemplos pré-definidos
A interface exibe sugestões de perguntas, incluindo pelo menos 2 exemplos de cruzamento entre fontes.

---

## 6. Requisitos Não-Funcionais

| Categoria | Requisito |
| :--- | :--- |
| Performance | Primeira consulta em < 10 s; consultas cacheadas em < 2 s |
| Disponibilidade | Deploy em Vercel (free tier); banco na nuvem com uptime do free tier |
| Custo | Zero custo de infraestrutura (Vercel free + banco free tier + Hugging Face free + OpenRouter free) |
| Portabilidade | Não depende de instalação local; roda no navegador ou servidor cloud |
| Manutenibilidade | Ingestão 100% automatizada via GitHub Actions; schema versionado no repositório |
| Manutenção automática | Pipeline roda 1x/dia, horário de baixa demanda; alerta simples de falha no log do GitHub Actions |
| Documentação | README com exemplos de perguntas, link para os datasets no HF e instruções de deploy |

---

## 7. Arquitetura de Alto Nível

```
Hugging Face (Parquet/CSV)
     │  (1x/dia, 03:00 UTC, baixa demanda)
     ▼
┌─────────────────┐
│ GitHub Actions  │  Ingestão automática: download → upsert no banco
│ (Workflow)      │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Banco na Nuvem  │  Supabase / MotherDuck / ClickHouse (free tier)
│ (Postgres/DuckDB│  Tabelas indexadas dos 5 datasets de Toronto
│  /ClickHouse)   │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Semantic Layer  │  Arquivo de mapeamento: colunas técnicas → português
│ (schema.yml)    │  Sinônimos, descrições de negócio, tipos
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   Next.js       │  (Frontend + API Routes)
│   (Vercel)      │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   LLM (OpenRouter│  Geração de SQL a partir da pergunta + semantic layer
│   + Prompt PT-BR) │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   Banco na Nuvem│  Execução SQL (incluindo JOIN entre datasets)
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Router de UI    │  Tabela, gráfico, mapa, KPI cards
└─────────────────┘
```

---

## 8. Stack Tecnológica

| Camada | Tecnologia | Justificativa |
| :--- | :--- | :--- |
| Fonte de dados | Hugging Face Hub (Parquet/CSV) | Datasets já versionados pelas Actions do GitHub; free |
| Ingestão | GitHub Actions (Python/Shell) | Automatização 1x/dia, horário de baixa demanda; sem servidor próprio |
| Banco | Supabase (Postgres) ou MotherDuck (DuckDB serverless) | Free tier, aceita upload de Parquet, roda na nuvem |
| Semantic layer | YAML/JSON versionado no repo | Mapeamento de colunas para português; LLM lê antes de gerar SQL |
| Frontend | Next.js (App Router) + TypeScript | SSR, API routes, deploy fácil na Vercel |
| IA / SQL | OpenRouter + modelo gratuito | Tradução PT-BR → SQL sem custo |
| Visualização | Recharts + Leaflet/Mapbox + shadcn/ui | Componentes modernos e responsivos |
| Hospedagem | Vercel (free tier) | Deploy automático via Git |

---

## 9. Fontes de Dados (Hugging Face → Banco)

| Dataset | Linhas aproximadas | Uso principal | Cruzamentos potenciais |
| :--- | :--- | :--- | :--- |
| `building_permits_active` | ~195.000 | Alvarás, custo/m², lead time | × `utility_cut_permits` (endereço/via) |
| `utility_cut_permits` | ~97.000 | Cortes de vala, concessionárias | × `road_resurfacing` (GEO_ID / proximidade) |
| `road_resurfacing` | ~1.500 | Recapeamento, geometria LineString | × `utility_cut_permits` (risco de escavação) |
| `bridge_structures` | ~1.800 | Pontes, condição estrutural | × `capital_projects` (macro-obras próximas) |
| `capital_projects` | 47 | Macro-obras, Capex municipal | × `road_resurfacing` (interferência viária) |

---

## 10. Fluxo de Usuário (Exemplos)

| Pergunta do usuário | Fontes cruzadas | Componente renderizado |
| :--- | :--- | :--- |
| *"Qual o custo médio por metro quadrado de alvarás na Ward 14?"* | `building_permits_active` | Gráfico de barras + KPI card |
| *"Onde há cortes de vala programados na Exbury Rd?"* | `utility_cut_permits` | Mapa Leaflet |
| *"Quais vias com recapeamento planejado têm cortes da Enbridge nos próximos 12 meses?"* | `road_resurfacing` × `utility_cut_permits` | Mapa + tabela de alertas |
| *"Qual a evolução de recapeamento por mês em 2025?"* | `road_resurfacing` | Gráfico de linha |
| *"Quais pontes em estado Poor ficam perto de macro-obras de saneamento?"* | `bridge_structures` × `capital_projects` | Mapa + tabela |
| *"Quais construtoras têm mais alvarás de demolição?"* | `building_permits_active` | Gráfico de barras + tabela |

---

## 11. Rotina de Manutenção Automática

| Item | Frequência | Horário | Descrição |
| :--- | :--- | :--- | :--- |
| Ingestão dos dados | 1 vez por dia | 03:00 UTC (baixa demanda) | GitHub Actions baixa Parquet/CSV do Hugging Face e faz upsert no banco na nuvem |
| Verificação de falha | Após cada execução | Automática | Log do GitHub Actions registra sucesso ou erro; notificação simples via issue se falhar |
| Atualização do semantic layer | Conforme novo dataset | Sob demanda | Commit manual no repo quando uma nova fonte é adicionada |
| Limpeza de cache | Semanal | Automática | Limpeza de consultas antigas no cache da aplicação |

---

## 12. Riscos e Mitigações

| Risco | Impacto | Mitigação |
| :--- | :--- | :--- |
| LLM gera SQL inválido ou inseguro | Erro na consulta | Allowlist de comandos (SELECT apenas); exibir erro amigável |
| Falha na ingestão diária | Dados defasados | Log no GitHub Actions; retry automático na próxima execução |
| Banco na nuvem indisponível | App sem dados | Mensagem clara de falha; retry automático no frontend |
| Join complexo entre tabelas grandes | Lentidão | Índices no banco; limitar a JOINs leves ou pré-agregar quando possível |
| Custo do OpenRouter exceder free tier | Cobrança inesperada | Usar modelos gratuitos e limitar tokens por consulta |

---

## 13. Critérios de Aceite (MVP)

- [ ] Repositório privado criado no GitHub com leitura para `belarmino85`
- [ ] Banco na nuvem provisionado (free tier) com os 5 datasets carregados
- [ ] GitHub Actions configurado para ingestão automática 1x/dia, 03:00 UTC
- [ ] Semantic layer versionada no repositório
- [ ] Next.js rodando na Vercel com acesso via URL
- [ ] Usuário digita uma pergunta em português e recebe componente visual (tabela, gráfico ou mapa)
- [ ] Pelo menos 1 consulta de cruzamento entre 2 fontes funciona (ex: recapeamento × cortes de vala)
- [ ] README documenta exemplos de perguntas, incluindo cruzamentos, e link para os datasets no HF

---


