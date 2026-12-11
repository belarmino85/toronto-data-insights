# toronto-data-insights
Platform for data exploration using open datasets from Toronto

# Toronto Generative UI

Interface generativa de consultas cruzadas sobre dados abertos da cidade de Toronto.

---

## O que faz

Você digita uma pergunta em português natural e a aplicação responde com um **componente visual dinâmico** (tabela, gráfico de barras, gráfico de linha, mapa ou KPI cards) consultando um **banco de dados na nuvem** alimentado automaticamente pelos datasets de Toronto.

Não há instalação local. O banco é populado por ingestão automática via GitHub Actions (1 vez por dia, horário de baixa demanda) a partir dos arquivos no Hugging Face.

---

## Datasets de Toronto (via Hugging Face → Banco na Nuvem)

| Dataset | Linhas aproximadas | Uso principal |
| :--- | :--- | :--- |
| `building_permits_active` | ~195.000 | Alvarás, custo/m², lead time de licenciamento |
| `utility_cut_permits` | ~97.000 | Cortes de vala, concessionárias, dig-once |
| `road_resurfacing` | ~1.500 | Recapeamento de vias, geometria LineString |
| `bridge_structures` | ~1.800 | Pontes, condição estrutural, manutenção |
| `capital_projects` | 47 | Macro-obras, contexto de Capex municipal |

---

## Exemplos de perguntas

- *"Quais vias serão recapeadas na Ward 10 nos próximos 90 dias?"*
- *"Qual o custo médio por metro quadrado de alvarás na Ward 14?"*
- *"Onde há cortes de vala programados na Exbury Rd?"*
- *"Qual a evolução de recapeamento por mês em 2025?"*
- *"Quais pontes estão em estado Poor?"*
- *"Quais vias com recapeamento planejado têm cortes da Enbridge nos próximos 12 meses?"* (cruzamento de fontes)
- *"Quais pontes em estado Poor ficam perto de macro-obras de saneamento?"* (cruzamento de fontes)

---

## Stack

- **Fonte:** Hugging Face Hub (Parquet/CSV)
- **Ingestão:** GitHub Actions (Python/Shell) — 1x/dia, 03:00 UTC (baixa demanda)
- **Banco:** Supabase (Postgres) ou MotherDuck (DuckDB serverless) — free tier
- **Semantic layer:** `semantic_layer/schema.yml` — mapeamento de colunas para português
- **Frontend:** Next.js (App Router) + TypeScript + Tailwind
- **IA / SQL:** OpenRouter (modelo gratuito) → SQL com suporte a JOIN
- **Visualização:** Recharts, Leaflet/Mapbox, shadcn/ui
- **Hospedagem:** Vercel (free tier)

---

## Documentação

- `docs/PRD.md` — Product Requirements Document completo
- `docs/ROADMAP.md` — Cronograma de 8 semanas e entregáveis
- `semantic_layer/schema.yml` — Mapeamento semântico das colunas

---

## Rotina de Manutenção

| Item | Frequência | Horário |
| :--- | :--- | :--- |
| Ingestão automática | 1 vez por dia | 03:00 UTC (baixa demanda) |

---

## Acesso

Manter repositório privado até o lançamento de versão funcional. 

---
