**Português** | [English](README.en.md) | [Français](README.fr.md)

# Toronto Data Insights

**Cruzamento de fontes múltiplas sobre os dados abertos de Toronto, com uma IA analista que avalia a pergunta antes de responder.**

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Vercel AI SDK](https://img.shields.io/badge/Vercel_AI_SDK-7-000000?logo=vercel)](https://ai-sdk.dev)
[![OpenRouter](https://img.shields.io/badge/LLM-OpenRouter-6566F1)](https://openrouter.ai)
[![DuckDB](https://img.shields.io/badge/DuckDB-OLAP-FFF000?logo=duckdb&logoColor=black)](https://duckdb.org)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![uv](https://img.shields.io/badge/uv-package_manager-DE5FE9)](https://docs.astral.sh/uv)
[![Hugging Face](https://img.shields.io/badge/Hugging_Face-Datasets-FFD21E?logo=huggingface&logoColor=black)](https://huggingface.co)
[![Parquet](https://img.shields.io/badge/Apache_Parquet-columnar-50ABF1?logo=apacheparquet&logoColor=white)](https://parquet.apache.org)
[![H3](https://img.shields.io/badge/H3-res._9-1F6FEB)](https://h3geo.org)
[![MapLibre](https://img.shields.io/badge/MapLibre_GL-6-396CB2?logo=maplibre&logoColor=white)](https://maplibre.org)
[![Recharts](https://img.shields.io/badge/Recharts-3-22B5BF)](https://recharts.org)
[![Zod](https://img.shields.io/badge/Zod-4-3E67B1?logo=zod&logoColor=white)](https://zod.dev)
[![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-CI%2FELT-2088FF?logo=githubactions&logoColor=white)](https://github.com/features/actions)
[![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel)](https://vercel.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

![Data Engineering](https://img.shields.io/badge/-Data_Engineering-555)
![ELT](https://img.shields.io/badge/-ELT-555)
![Lakehouse](https://img.shields.io/badge/-Lakehouse_(Medallion)-555)
![Data Contracts](https://img.shields.io/badge/-Data_Contracts_(manifestos)-555)
![Data Quality](https://img.shields.io/badge/-Data_Quality_Tests-555)
![Geospatial](https://img.shields.io/badge/-Geospatial_Analytics-555)
![Statistics](https://img.shields.io/badge/-Permutation_Tests-555)
![FDR](https://img.shields.io/badge/-Benjamini--Hochberg-555)
![LLM Agents](https://img.shields.io/badge/-LLM_Tool_Calling-555)
![Generative UI](https://img.shields.io/badge/-Generative_UI-555)
![Guardrails](https://img.shields.io/badge/-LLM_Guardrails-555)
![LLM Evals](https://img.shields.io/badge/-LLM_Evals_(pass^k)-555)
![i18n](https://img.shields.io/badge/-i18n_pt%2Fen%2Ffr-555)
![ADR](https://img.shields.io/badge/-ADRs-555)

---

## Visão geral

A prefeitura de Toronto publica centenas de datasets: alvarás de construção, cortes de vala das concessionárias, recapeamento de vias, pontes, obras de capital. Cada um vem em formato próprio, com chaves próprias, e cruzá-los costuma exigir um JOIN escrito à mão para cada par de fontes.

Este projeto resolve isso em duas camadas:

1. **Um núcleo de dados com eixos comuns.** Todo dataset é ligado, uma única vez, a espaço (célula H3 res. 9, ward, trecho de via `centreline_id`) e a tempo (mês). A partir daí, qualquer fonte cruza com qualquer outra pelo eixo comum, sem código novo. Adicionar uma fonte é escrever um manifesto YAML validado por JSON Schema.
2. **Uma IA analista com regras de rigor.** O usuário pergunta em linguagem natural (português, inglês ou francês). Perguntas descritivas são respondidas na hora, com componentes visuais. Perguntas que pedem associação passam por triagem, plano, prévia em amostra e aprovação explícita antes de rodar; o resultado é submetido a uma revisão crítica determinística (testes de permutação, correção de comparações múltiplas, normalização por exposição) e recebe um nível de confiança. A plataforma nunca afirma causa.

O princípio que atravessa todo o desenho: **quem impõe os limites é o banco e o código, não o prompt.** O SQL gerado pela IA roda numa sessão DuckDB somente leitura, com acesso externo desligado e configuração travada; números citados na resposta são conferidos contra os resultados das ferramentas; o contexto entre perguntas é assinado com HMAC.

---

## Funcionalidades

| Área | O que entrega |
| :--- | :--- |
| **Chat analítico** | Perguntas em pt/en/fr; respostas como componentes React (ranking, série temporal, mapa de células H3, mapa de pontos, KPIs, tabela), um componente por ferramenta |
| **Módulo Analista** | Triagem com quatro vereditos (direto, estudo, reformular, inviável), plano de análise editável, prévia em amostra, aprovação, execução e revisão crítica |
| **Métodos analíticos** | Coocorrência espaço-temporal, defasagem (lead-lag), correlação (Pearson/Spearman) e anomalias, todos contra o acaso por permutação com semente fixa |
| **Níveis de confiança** | Descritivo, Associação fraca, Associação consistente, decididos por regras, nunca pelo modelo |
| **Aba Dados** | Grade paginada com filtro avançado, perfil de coluna (preenchimento, distintos, quartis, histograma), exportação CSV e consulta reproduzível |
| **Seleções salvas** | Filtros nomeados e imutáveis, citáveis no prompt com `@`; a ferramenta `cross_selections` cruza até 4 seleções por um eixo comum |
| **Mapa e caderno** | Camadas por fonte contadas por ward no recorte; caderno que fixa resultados com a consulta e a versão dos dados |
| **Catálogo** | 557 datasets do portal com busca por relevância (sinônimos pt/en), facetas e lentes temáticas; 71 prontos para cruzar entram no estudo com um clique |
| **Atualização contínua** | Ingestão diária e por evento, idempotente por impressão digital, com testes de dados; o servidor troca de versão do banco sem novo deploy |

---

## Arquitetura em uma página

```
Portal de dados abertos de Toronto (CKAN)
        │
        ▼
Lakehouse no Hugging Face (Parquet: silver, gold e camada Study com eixos comuns)
        │  repository_dispatch ao publicar + cron diário
        ▼
GitHub Actions: Ingestão (Python, uv, DuckDB spatial/h3)
  manifestos YAML ─► ELT em SQL ─► limpeza ─► eventos ─► sinais (H3, ward, trecho, mês)
  testes de dados ─► testes de limites do banco ─► publicação versionada (ponteiro + arquivo)
        │
        ▼
Dataset público no Hugging Face: db/current.json + db/toronto-<data>-<impressão>.duckdb
        │  download no cold start, releitura do ponteiro a cada 15 min
        ▼
Vercel (Next.js 16, funções Node)
  /api/chat ── agente (AI SDK) ── ferramentas tipadas (Zod) ── DuckDB somente leitura
  /api/tabela, /api/drilldown, /api/query ── consultas prontas, sem LLM
        │
        ▼
Interface em três colunas: configuração do estudo | chat | painel (Mapa, Dados, Artefatos, Caderno)
```

O detalhamento de cada camada, fluxo e decisão está em **[README_HOW_IT_WORKS.md](README_HOW_IT_WORKS.md)**.

---

## Stack

| Camada | Tecnologias |
| :--- | :--- |
| Fonte | Portal de dados abertos de Toronto (CKAN), lakehouse em Parquet no Hugging Face |
| Ingestão | Python 3.12, uv, DuckDB (extensões `spatial`, `h3`, `httpfs`), JSON Schema, pytest |
| Orquestração | GitHub Actions (cron, `repository_dispatch`, `workflow_dispatch`), issue automática em falha |
| Banco analítico | DuckDB embarcado, arquivo versionado publicado num dataset do Hugging Face (ADR-001) |
| Backend | Next.js 16 (App Router, route handlers), TypeScript, `@duckdb/node-api`, Zod |
| IA | Vercel AI SDK 7, OpenRouter (cadeia de modelos com fallback), provedor OpenAI-compatível |
| Frontend | React 19, Tailwind CSS 4 (container queries, tema claro e escuro), Recharts, MapLibre GL, h3-js |
| Qualidade | node:test, pytest, ESLint, `tsc --noEmit`, avaliações de triagem, exatidão (pass^k) e de estudos |
| Hospedagem | Vercel (Hobby), custo zero de infraestrutura |

---

## Dados

Fonte: dataset público [`belarminodrive/toronto-infrastructure-lakehouse`](https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse).

| Fonte curada | Linhas (dez/2026) | Uso principal |
| :--- | ---: | :--- |
| `building_permits_active` | 185.222 | Alvarás, tipo de obra, custo estimado |
| `utility_cut_permits` | 88.927 | Cortes de vala por concessionária |
| `bridge_structures` | 1.829 | Pontes e condição estrutural |
| `road_resurfacing` | 1.588 | Recapeamento planejado, com geometria |
| `capital_projects` | 46 | Macro-obras |
| `address_points`, `intersection_file`, `toronto_centreline` | referência | Georreferência, wards e trechos de via |

Além das fontes curadas, a camada Study do lakehouse traz dezenas de datasets já enriquecidos com os eixos comuns, carregados sob demanda (ADR-002). Dicionário completo: [docs/dicionario-de-dados.md](docs/dicionario-de-dados.md).

---

## Exemplos de perguntas

Consulta direta:
- *"Quais concessionárias têm mais cortes de vala na Ward 10?"*
- *"Como evoluíram os alvarás de construção emitidos por mês em 2026?"*

Estudo (triagem, plano, prévia e aprovação):
- *"Cortes de vala acontecem em vias recém-recapeadas mais do que o acaso explica?"*
- *"Alvarás de construção antecedem cortes de vala? Com quantos meses de defasagem?"*
- *"Quais wards fugiram do padrão de cortes de vala neste mês?"*

Reformuladas ou recusadas, com a explicação:
- *"Pontes causam cortes de vala?"* (pergunta causal sem mecanismo)
- *"Qual o custo por m² dos alvarás?"* (não há área nos dados)

---

## Como rodar

Pré-requisitos: Node.js 24, Python 3.12 com [uv](https://docs.astral.sh/uv).

```bash
npm ci
cp .env.example .env.local     # preencha OPENROUTER_APIKEY e OPENROUTER_LLM_MODEL_001..004
uv sync
npm run ingest:build           # gera data/toronto.duckdb a partir do lakehouse
npm run dev                    # http://localhost:3000
```

| Comando | Função |
| :--- | :--- |
| `npm run test:unit` | Regras do Analista, estatística, roteamento, i18n, seleções, versão do banco |
| `npm run test:db` | Limites do banco e ferramentas do agente contra o DuckDB real |
| `npm run ingest:test` | Testes da ingestão (manifestos, núcleo, testes de dados, gabaritos) |
| `npm run eval` | Vereditos da triagem em 34 perguntas, inclusive perguntas ruins, em pt/en/fr |
| `npm run eval:golden -- URL --runs 3` | Exatidão numérica contra gabaritos calculados no banco, com pass^k |
| `node scripts/eval-study.mjs URL` | Estudos ponta a ponta: triagem, plano, prévia e execução |

---

## Documentação

| Documento | Conteúdo |
| :--- | :--- |
| [README_HOW_IT_WORKS.md](README_HOW_IT_WORKS.md) | Funcionamento detalhado: camadas, fluxos, subfluxos, segurança, estatística, testes |
| [PRD](PRD_Toronto-Generative-UI.md) | Requisitos, núcleo de dados, módulo Analista, segurança, critérios de aceite |
| [Roadmap](Roadmap_Toronto-Generative-UI.md) | Fases, entregáveis e próximos passos |
| [ADR-001](docs/adr/001-banco-analitico.md) | Banco analítico: medições, alternativas e a migração de Blob para dataset público |
| [ADR-002](docs/adr/002-fontes-study-sob-demanda.md) | Fontes da camada Study carregadas sob demanda |
| [Dicionário de dados](docs/dicionario-de-dados.md) | Colunas, tipos, descrições e conceitos, gerado dos manifestos |

---

## Licença

[MIT](LICENSE). Dados: Open Government Licence – Toronto.
