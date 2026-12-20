[Português](README.md) | **English** | [Français](README.fr.md)

# Toronto Data Insights

**An AI analyst over 26 million records of Toronto open data: it crosses any source with any other through space and time, and assesses the question before answering it.**

[Open the app](https://toronto-data-insights.vercel.app) · [How it works](README_HOW_IT_WORKS.en.md) · [Architecture decisions](docs/adr/)

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vercel AI SDK](https://img.shields.io/badge/Vercel_AI_SDK-7-000000?logo=vercel)](https://ai-sdk.dev)
[![DuckDB](https://img.shields.io/badge/DuckDB-OLAP-FFF000?logo=duckdb&logoColor=black)](https://duckdb.org)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![H3](https://img.shields.io/badge/H3-res._9-1F6FEB)](https://h3geo.org)
[![MapLibre](https://img.shields.io/badge/MapLibre_GL-6-396CB2?logo=maplibre&logoColor=white)](https://maplibre.org)
[![Hugging Face](https://img.shields.io/badge/Hugging_Face-Datasets-FFD21E?logo=huggingface&logoColor=black)](https://huggingface.co)
[![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-ELT-2088FF?logo=githubactions&logoColor=white)](https://github.com/features/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## The problem

The [City of Toronto open data portal](https://open.toronto.ca/catalogue/) publishes more than 550 datasets: traffic collisions, police incidents, transit delays, health inspections, building permits, zoning, water and sewer networks, street trees. Each one has its own format, keys and granularity. Answering something as simple as *"where do serious collisions cluster relative to school zones?"* means downloading, cleaning, geocoding and writing a JOIN for every pair of sources.

## The solution

1. **A data core built on common axes.** Every dataset is linked once to space (H3 res. 9 cell, ward, road segment `centreline_id`) and time (month). From then on, any source crosses with any other with no new code. A new source comes in through a YAML manifest validated by JSON Schema.
2. **An AI analyst bound by rules of rigour.** Questions arrive in Portuguese, English or French. Descriptive queries are answered immediately with maps, time series and rankings. Association questions go through triage, an editable plan, a preview on a sample and user approval; the result then goes through a deterministic critical review (permutation tests, Benjamini-Hochberg correction, exposure normalization) and receives a confidence level. The platform never claims causation.

The principle behind the whole design: **the database and the code enforce the limits, not the prompt.**

---

## The data

Primary source: the [City of Toronto open data catalogue](https://open.toronto.ca/catalogue/) (Open Government Licence – Toronto), mirrored as Parquet in the lakehouse [`belarminodrive/toronto-infrastructure-lakehouse`](https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse).

**557** portal datasets catalogued and searchable in the app; **71** of them, in **125 tables** and **26.5 million rows**, already linked to the common axes and ready to cross.

| Theme | Highlights | Volume |
| :--- | :--- | ---: |
| **Mobility and road safety** | Collisions involving killed or seriously injured persons (KSI), police-reported collisions, midblock and intersection traffic counts since 1984, Watch Your Speed sign readings, traffic calming, cycling network | 18 million |
| **Public transit** | TTC bus, streetcar and subway delays, with cause and duration | 189 thousand |
| **Public safety** | Major crime indicators, shootings and firearm discharges, thefts from vehicles and bicycle thefts | 609 thousand |
| **Emergencies** | Incidents and fires attended by Toronto Fire Services since 2011 | 2 million |
| **Housing and urban development** | Active and cleared building permits, development applications, Committee of Adjustment, zoning reviews and zoning (By-law 569-2013), short-term rentals, apartment building evaluations | 1.5 million |
| **Enforcement and health** | DineSafe health inspections, municipal licensing investigations, construction violations, beach water quality | 630 thousand |
| **Urban infrastructure** | Utility cut permits, road resurfacing and reconstruction, sidewalks, bridges, water, sewer and drainage networks | 900 thousand |
| **Environment and amenities** | Street trees, rooftop solar potential (SolarTO), green spaces, parks, schools, child care centres, street furniture, neighbourhood profiles (2001 to 2016 censuses) | 1.4 million |

The reference axes (address points, intersections and road centrelines) geocode everything. Full column and concept dictionary: [docs/dicionario-de-dados.md](docs/dicionario-de-dados.md).

---

## Example questions

**Direct query**, answered in seconds:
- *"Which wards have the most serious collisions involving pedestrians in 2025?"*
- *"How have TTC subway delays changed month by month, and what are the most frequent causes?"*
- *"Where are the establishments with the most DineSafe infractions?"*

**Study**, with triage, plan, preview and approval:
- *"Do bicycle thefts track the supply of bike parking by ward?"*
- *"Are there more serious collisions near school zones with speed signs than chance explains?"*
- *"Do building permits precede utility cuts on the same road segment? With how many months of lag?"*

**Reframed or declined**, with an explanation:
- *"Do speed cameras cause fewer crashes?"* (causal question; the platform offers the associative version)
- *"What is the cost per m² of building permits?"* (the data has no floor area)

---

## Engineering highlights

| Area | What was built |
| :--- | :--- |
| **Guardrails in the database** | AI-generated SQL runs in a read-only DuckDB session with external access disabled, configuration locked, and time and row limits. Numbers quoted in an answer are checked against tool outputs; context between questions is HMAC-signed |
| **Defensible statistics** | Space-time co-occurrence, lead-lag, correlation and anomalies, all tested against chance by permutation with a fixed seed. Multiple-comparison correction accumulates across the session, so testing hypotheses until one "works" does not |
| **Generative UI** | Each agent tool has a React component: H3 cell map, point map, time series, ranking, KPIs, table. A data grid with advanced filtering, column profiling and reproducible queries |
| **Data engineering** | Ingestion in Python, uv and DuckDB (`spatial`, `h3`) orchestrated by GitHub Actions, daily and event-driven, idempotent by fingerprint, with data tests. The database is published versioned and the server switches versions without a redeploy |
| **LLM resilience** | Model chain through OpenRouter with automatic fallback across groups (model removed from the catalogue, quota, credits), context-window filtering and a daily budget for paid models |
| **Quality** | Unit tests and database-limit tests (node:test, pytest), triage evaluation on 34 questions, including bad ones, in three languages, and numerical accuracy against golden answers (pass^k) |
| **Zero cost** | Vercel Hobby, a public Hugging Face dataset and free models by default (ADR-001) |

---

## Architecture

```
open.toronto.ca (CKAN) ──► Hugging Face lakehouse (Parquet: silver, gold, Study layer)
                                   │  repository_dispatch on publish + daily cron
                                   ▼
             GitHub Actions: YAML manifests ─► SQL ELT ─► H3 / ward / segment / month axes
                             data tests ─► versioned publication of the DuckDB file
                                   │
                                   ▼
             Vercel (Next.js 16): /api/chat ── agent (AI SDK) ── typed tools (Zod)
                                   │                       └──► read-only DuckDB
                                   ▼
             Interface: study | chat | panel (Map, Data, Artifacts, Notebook)
```

Every layer, flow and decision is detailed in [README_HOW_IT_WORKS.en.md](README_HOW_IT_WORKS.en.md).

| Layer | Technologies |
| :--- | :--- |
| Ingestion | Python 3.12, uv, DuckDB (`spatial`, `h3`, `httpfs`), JSON Schema, pytest, GitHub Actions |
| Backend | Next.js 16 (App Router), strict TypeScript, `@duckdb/node-api`, Zod |
| AI | Vercel AI SDK 7, OpenRouter, OpenAI-compatible provider (NVIDIA) as a fallback |
| Frontend | React 19, Tailwind CSS 4, Recharts, MapLibre GL, h3-js; interface in pt, en and fr |

---

## Running locally

Prerequisites: Node.js 24 and Python 3.12 with [uv](https://docs.astral.sh/uv).

```bash
npm ci
cp .env.example .env.local     # OPENROUTER_APIKEY and OPENROUTER_LLM_MODEL_001..004
uv sync
npm run ingest:build           # builds data/toronto.duckdb from the lakehouse
npm run dev                    # http://localhost:3000
```

| Command | Purpose |
| :--- | :--- |
| `npm run test:unit` | Analyst rules, statistics, routing, model fallback, i18n |
| `npm run test:db` | Database limits and agent tools against the real DuckDB |
| `npm run ingest:test` | Ingestion tests: manifests, core, data tests |
| `npm run eval` | Triage verdicts on 34 questions, in pt, en and fr |
| `npm run eval:golden -- URL --runs 3` | Numerical accuracy against golden answers computed in the database |

---

## Documentation

| Document | Contents |
| :--- | :--- |
| [How it works](README_HOW_IT_WORKS.en.md) | Layers, flows, security, statistics and tests in detail |
| [PRD](PRD_Toronto-Generative-UI.en.md) and [Roadmap](Roadmap_Toronto-Generative-UI.en.md) | Requirements, acceptance criteria, phases and next steps |
| [ADR-001](docs/adr/001-banco-analitico.md) and [ADR-002](docs/adr/002-fontes-study-sob-demanda.md) | Analytical database and on-demand sources |
| [Data dictionary](docs/dicionario-de-dados.md) | Columns, types and concepts, generated from the manifests |

---

## License

Code: [MIT](LICENSE). Data: [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/), via [open.toronto.ca/catalogue](https://open.toronto.ca/catalogue/).
