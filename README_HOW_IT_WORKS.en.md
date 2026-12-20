[Português](README_HOW_IT_WORKS.md) | **English** | [Français](README_HOW_IT_WORKS.fr.md)

# How it works

This document describes Toronto Data Insights end to end: data origin, ingestion, data model, analytical database, AI agent, Analyst module, statistics, interface, security, operations and testing strategy. Each section points to the files where the logic lives.

Contents

1. [Design principles](#1-design-principles)
2. [Component view](#2-component-view)
3. [Data pipeline](#3-data-pipeline)
4. [Data model: common axes](#4-data-model-common-axes)
5. [Analytical database in production](#5-analytical-database-in-production)
6. [AI agent](#6-ai-agent)
7. [Analyst module](#7-analyst-module)
8. [Statistical methods and critical review](#8-statistical-methods-and-critical-review)
9. [Interface](#9-interface)
10. [Saved selections and crossing by axis](#10-saved-selections-and-crossing-by-axis)
11. [Security and guardrails](#11-security-and-guardrails)
12. [Internationalization](#12-internationalization)
13. [Observability and cost](#13-observability-and-cost)
14. [Quality: tests and evaluations](#14-quality-tests-and-evaluations)
15. [CI/CD and operations](#15-cicd-and-operations)
16. [Repository map](#16-repository-map)
17. [Decisions and trade-offs](#17-decisions-and-trade-offs)

---

## 1. Design principles

| Principle | Where it shows up in the code |
| :--- | :--- |
| **The database enforces the limits, not the prompt** | Read-only DuckDB session, `enable_external_access = false`, `lock_configuration = true`, bounded time and rows (`lib/db/connection.ts`) |
| **Common axes instead of pairwise JOINs** | Each dataset is linked once to H3 res. 9, ward, `centreline_id` and month; crossings use only these axes (`ingestion/core.py`) |
| **New source = manifest** | `catalog/datasets/<name>.yml`, validated by `catalog/schema.json`; no new crossing code |
| **No study without triage and preview** | Routing decided on the server from tool results, not from the model's text (`lib/analyst/routing.ts`) |
| **Deterministic rules wherever there is a decision** | Triage verdict, confidence level, presentation component and suggestions are pure, tested functions; the model proposes, the code decides |
| **Never causal language** | Three allowed levels (Descriptive, Weak association, Consistent association); causal terms in the final text are detected and logged |
| **One component per tool** | `lib/tools/<name>.ts` pairs with `components/tools/<name>.tsx`, registered in `components/tools/registry.tsx` |
| **Zero infrastructure cost** | Hugging Face, GitHub Actions, Vercel Hobby and free OpenRouter models, with a budget and fallback |
| **Reproducibility** | Fixed seed in permutation tests, data version stamped on every result, exportable SQL query |

---

## 2. Component view

```
                    ┌──────────────────────────────────────────────┐
                    │ City of Toronto open data portal (CKAN)      │
                    └──────────────────────┬───────────────────────┘
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │ Lakehouse on Hugging Face (Parquet)          │
                    │ silver · gold · study/<name>.parquet         │
                    │ status.json · study/manifest.json            │
                    └───────┬──────────────────────────┬───────────┘
          repository_dispatch│ + cron                  │ HTTPS, on demand
                            ▼                          │
  ┌────────────────────────────────────────────┐       │
  │ GitHub Actions: ingestion                  │       │
  │ fingerprint ─► validate ─► build_db        │       │
  │ ─► checks ─► test:db ─► hf_db.py publish   │       │
  └───────────────────────┬────────────────────┘       │
                          ▼                            │
  ┌────────────────────────────────────────────┐       │
  │ Public Hugging Face dataset                │       │
  │ db/current.json (pointer)                  │       │
  │ db/toronto-<date>-<fingerprint>.duckdb     │       │
  └───────────────────────┬────────────────────┘       │
                          ▼ cold start + re-read       ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │ Vercel: Next.js 16 (Node functions)                              │
  │                                                                  │
  │  /api/chat ─► scope ─► signed context ─► agent (AI SDK)          │
  │                 └─► tools (Zod) ─► read-only DuckDB              │
  │  /api/tabela · /api/drilldown · /api/query · /api/estudo         │
  │  /api/fontes · /api/wards · /api/pedidos · /api/health           │
  └───────────────────────┬──────────────────────────────────────────┘
                          ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │ Browser: React 19                                                │
  │ study bar  │ chat (Generative UI) │ Map · Data ·                 │
  │ (sources, scope, mode)            │ Artifacts · Notebook         │
  └──────────────────────────────────────────────────────────────────┘
```

---

## 3. Data pipeline

### 3.1 Origin

The sibling repository `toronto-infrastructure-lakehouse` extracts the CKAN portal and publishes a medallion-architecture lakehouse on Hugging Face: a **silver** layer (clean tables per source), **gold** (thematic marts) and **study** (portal datasets already enriched with lat/lon, H3, ward and period, described in `study/manifest.json`). When it publishes, it fires a `repository_dispatch` of type `lakehouse-published`.

### 3.2 Data contract: the manifest

Each curated source is described by a YAML file in `catalog/datasets/`, validated by `catalog/schema.json`:

- **Identity and grain:** `name`, `id`, grain description, texts in pt, en and fr (`i18n`).
- **Space:** strategy `point`, `line`, `geo_id_lookup` (resolved through address or intersection) or `none`.
- **Time:** start and end columns, valid range (`valid_range`, e.g. `today+5y`) and granularity.
- **Dimensions and metrics:** aggregatable columns, value normalization maps (`catalog/maps/`) and metric expressions (`count(*)`, `sum(...)`).
- **Privacy:** `drop_columns` lists columns that are never loaded.
- **Coverage:** notes on geolocation, invalid dates in the source and refresh frequency.

`ingestion/validate.py --remote` checks, beyond the schema, that every column referenced actually exists in the source Parquet.

### 3.3 Ingestion workflow (`.github/workflows/ingest.yml`)

```
trigger (dispatch | cron 14:23 UTC | manual with force)
  │
  ├─ fingerprint.py: hash of the lakehouse status.json + ingestion code
  ├─ hf_db.py check: compare with the fingerprint of the published pointer
  │    └─ equal ─► stop (idempotent, no cost)
  ├─ pytest + validate --remote
  ├─ build_db.py --require-geo
  │    ├─ ELT: reads Parquet over httpfs, applies db/clean/*.sql
  │    ├─ core.py: events, event_cells, signals, normalizers, catalog
  │    └─ checks.py: data tests (a failure blocks publication)
  ├─ npm run test:db: guardrails and tools against the freshly built database
  ├─ hf_db.py publish: one commit with the versioned file, the pointer and the
  │    removal of versions beyond the three most recent
  └─ failure at any step ─► opens or comments on the "Ingestao falhou" issue
```

### 3.4 Building the core (`ingestion/core.py`)

- **Points:** coordinates read from GeoJSON with DuckDB JSON functions; points outside the Toronto bounding box are discarded.
- **Lines:** sampled every 25 m (well below the roughly 174 m edge of an H3 res. 9 cell); each sample carries its share of the length, which gives metres of road per cell in `event_cells`.
- **Lengths:** local equirectangular approximation, with negligible error at city scale.
- **Address and intersection lookup:** sources without coordinates (e.g. road cuts) inherit the position from `address_points` or `intersection_file`, and the `located_by` field records the path.
- **Ward and road segment:** assigned spatially; `centreline_id` links events to `toronto_centreline` segments.
- **Signals:** aggregated by unit (cell, ward, city) and period; dimensions only at ward and city level, to keep size under control.
- **Normalizers:** area in km², road km (road classes only) and address points per cell and per ward, for exposure-based rates.

### 3.5 Data tests (`ingestion/checks.py`)

They run at the end of every build and block publication:

- **Core contract:** required columns in each table.
- **Privacy and documentation:** no `drop_columns` column loaded; every loaded column described in the manifest, and no described column that does not exist.
- **Integrity:** one event per source row and no repeated `event_id`.
- **Minimum coverage:** spatial, H3 and temporal, per source, against the declared minimums.
- **Domain:** events inside the Toronto bounding box; column tests from the manifest (value range, conversion rate).
- **Core consistency:** signals present at every expected level; normalizers with every ward and road km within the expected range.

### 3.6 Portal catalog

The `catalogo.yml` workflow reads the metadata of the portal's 557 datasets daily and writes `public/catalogo.json`, used by the faceted search in the UI. The 71 datasets with a file in the Study layer appear as "ready to cross"; the rest can be requested (`/api/pedidos`), and the queue guides the next ingestions.

---

## 4. Data model: common axes

| Table | Grain | Role |
| :--- | :--- | :--- |
| `catalog_datasets` | 1 per dataset | Manifest, row count, measured spatial and temporal coverage |
| `catalog_concepts` | 1 per concept | How to cross (e.g. "road", "utility"), with the columns of each source |
| `events` | 1 per record | `event_id`, `located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`, `t_start`, `t_end` |
| `event_cells` | line event × cell | Metres of line in each H3 cell |
| `signals` | unit × period × dataset × metric × dimension | Basis for correlation, anomalies and lag |
| `normalizers` | cell and ward | Area, road km, address points |

Why it works: with N sources, pairwise crossings would require N(N-1)/2 joins written and maintained by hand. With common axes, each source is linked once and any pair crosses through `h3_9`, `ward`, `centreline_id` or month. The lakehouse Study layer follows the same contract and comes in as views over local Parquet files (`lib/db/study_sql.ts`).

---

## 5. Analytical database in production

### 5.1 File origin (`lib/db/source.ts`, `lib/db/version.ts`)

- `DUCKDB_BASE_URL` points to the public dataset. On cold start the function reads `db/current.json`, downloads the `.duckdb` file to temporary disk as a partial file and renames it at the end, so a truncated database is never left behind.
- `SourceTracker` re-reads the pointer every 15 minutes in the background. When the version changes, it downloads the new one without blocking requests and switches; the old file is removed once in-flight queries finish.
- The path in the pointer is validated (only `db/<file>`, no parent traversal) before it becomes a URL.
- Before downloading a new version, it checks free space on the temporary disk (512 MB, shared with the Study layer).

### 5.2 Locked connection (`lib/db/connection.ts`)

- Read-only DuckDB instance, 2 threads, queries capped at 5 s and 10,000 rows (the SQL is wrapped in an outer `LIMIT` of cap + 1 to detect truncation).
- `allowed_directories` restricted to the Study sources directory; then `enable_external_access = false` and `lock_configuration = true`, which prevents the SQL itself from reopening access.
- **Leases** (`lib/db/lease.ts`): a count of in-flight queries per instance; a replaced instance (new database or changed sources) only closes once idle.
- **Result cache** (`lib/db/cache.ts`): keyed by data version, normalized SQL, parameters and row cap, so a result from the old database never answers for the new one.

### 5.3 On-demand Study layer (ADR-002)

The sources chosen by the user are downloaded from the lakehouse into a directory with its own disk budget (360 MB by default). When space runs out, the least recently used ones go first (LRU). Each source becomes a view over the local Parquet file, with the same axes as the curated sources.

---

## 6. AI agent

### 6.1 Lifecycle of a question (`app/api/chat/route.ts`)

```
POST /api/chat
  ├─ same origin? body size? per-IP rate? daily quota?
  ├─ input validation (Zod) and language
  ├─ scope filter: rules; doubtful cases ─► short classifier without tools
  │    └─ off topic ─► fixed answer with suggestions (no main model)
  ├─ context: only the new question + HMAC-signed summaries of previous answers
  ├─ catalog filtered by the study sources (up to 5) + scope (ward, period)
  ├─ cited selections: revalidated against the catalog
  ├─ instructions: versioned prompt (prompts/v5) + language + persona + selections
  ├─ streamText with prepareStep (per-step routing)
  │    ├─ typed tools: describe_catalog, triage_verdict, analysis_plan,
  │    │   query_data, rank_by, trend_over_time, kpi_summary, show_on_map,
  │    │   show_points, run_query, cross_selections, suggest_next_steps
  │    └─ each output becomes the React component of the same name
  ├─ narration filter: drops "I will compute..." from steps that call a tool
  ├─ on finish: number check, causal terms, code-generated suggestions,
  │    signed summary in metadata, chat_turn event in the log
  └─ error ─► friendly message (usage limit distinguished from the rest)
```

### 6.2 Routing between steps (`lib/analyst/routing.ts`)

The next step is decided by the result of the last tool, not by the model's text:

| Situation | Next step |
| :--- | :--- |
| First step | Only triage and catalog, with a mandatory call (`toolChoice: required`) |
| "study" verdict | `analysis_plan` is mandatory |
| Plan built | The model only writes; nothing runs before user approval |
| "reframe" or "infeasible" | The model only writes the explanation and alternatives |
| "direct" | Query tools, no plan |
| Query limit reached | Answer tools only |

### 6.3 Models and fallback (`lib/llm.ts`, `lib/llm_groups.ts`, `lib/llm_retry.ts`)

- **Model order:** `OPENROUTER_LLM_MODEL_001` to `004`, optionally followed by models from an OpenAI-compatible provider. OpenRouter receives groups of up to 3 models in the `models` parameter; free models (`:free` suffix and the `openrouter/free` router) and paid models never share a group, so that a 429 from the free quota does not hide the real error from the paid one.
- **Profiles:** "main" (triage, plan, queries) and "fast" (scope classification, final wording).
- **Failure before streaming:** moves to the next group (model removed from the catalogue, quota, insufficient credits).
- **Context window:** on every call, models with a smaller window (`CONTEXT_LIMITS`, e.g. `openrouter/free` at 200K) leave the group if the estimated request does not fit them, with a 10% margin.
- **Mandatory tool:** in steps where a tool call is required, the response is checked in full before proceeding; without the required call, it retries in the same group and then the following ones, up to 3 received responses; group errors return in milliseconds and do not use up an attempt, so the whole chain is tried. A `tool_choice_retry` event is logged. This absorbs free models that answer in text when they should call the tool.

### 6.4 Context without trusting the client (`lib/chat/context.ts`, `lib/chat/history.ts`)

The browser keeps the conversation for display, but any client can forge messages. So the server accepts, from previous turns, only the summaries it signed itself with HMAC at the end of each turn (question, answer, research brief, result sample), valid for 24 h. The session's list of statistical tests travels the same way.

### 6.5 Number check (`lib/chat/grounding.ts`)

At the end of the turn, every number quoted in the final text is looked up among the values returned by the tools, including totals, differences, changes and simple ratios between them, within the tolerance of the displayed rounding. Anything not found becomes a discreet warning on the message and is recorded in the turn log.

---

## 7. Analyst module

```
question
  └─ triage ──┬─ direct ──────► queries ─► answer
              ├─ reframe ─────► explanation + alternatives
              ├─ infeasible ──► explanation + what is missing
              └─ study ───────► plan ─► sample preview ─► approval
                                               └─► execution ─► critical review ─► presentation
```

### 7.1 Triage (`lib/analyst/triage.ts`)

The model classifies the question (type, sources, fields, mechanism). The rules check each criterion against the catalog and decide the verdict:

- **Sources and fields:** must exist; columns filled below the minimum cannot support a ranking or a crossing.
- **Coverage:** spatial and temporal coverage must reach the requested scope.
- **Causal questions:** without a plausible mechanism, they are reframed as associations.
- **Metrics:** requested without support in the data (e.g. cost per m² without floor area) lead to an infeasible verdict, explaining what is missing.

### 7.2 Analysis plan (`lib/analyst/plan.ts`)

- Revalidates the model's proposal against the catalog and picks the method (co-occurrence, lead-lag, correlation, anomalies).
- Applies the required normalization (by road km, area or addresses) and fixes the spatial unit and the period.
- Estimates the execution cost and sets the preview sample size.
- The user can edit the plan before approving it.

### 7.3 Preview, approval and execution (`lib/analyst/study.ts`, `lib/analyst/study_sql.ts`)

- The preview runs the same SQL on a sample and shows whether the full study has a chance of saying something.
- Full execution only happens after explicit approval (`/api/estudo`).
- SQL is built from fixed maps of identifiers validated by the plan; values always go as parameters. SQL only aggregates; the statistical test runs in TypeScript.

### 7.4 Presentation (`lib/analyst/presentation.ts`)

The model proposes a component; the rules choose it from the shape of the data (time series, ranking, map, KPI, table) and record every correction made.

---

## 8. Statistical methods and critical review

### 8.1 Methods (`lib/analyst/stats.ts`)

| Method | Question it answers | Test against chance |
| :--- | :--- | :--- |
| `coOccurrence` | Do two event types fall in the same unit and time window more than expected? | Temporal permutation: each B event keeps its unit and gets a period drawn from B's overall distribution, which already accounts for "busy places have more of everything" |
| `leadLag` | Does one signal precede the other? By how many periods? | Cross-correlation A(t) x B(t + k) after removing unit and period effects; chance estimated by swapping B series between units |
| `correlate` | Do two measures vary together across units? | Spearman with bootstrap interval and permutation p-value; with blocks (H3 res. 7 parent cell), permutation and bootstrap respect spatial autocorrelation |
| `anomalies` | Which units departed from their own pattern? | Deviation from the mean of the previous 12 periods, with a Poisson noise floor and the same period of the previous year as reference; flags only when the score exceeds the threshold and the Benjamini-Hochberg q-value is within the FDR |

- Seeded pseudo-random generator (`rng`): the same study gives the same p-value.
- The statistics are tested with known synthetic effects (a planted effect must be detected; shuffled data must not).

### 8.2 Multiple comparisons within a session (`lib/analyst/session.ts`)

Whoever tests many hypotheses eventually finds a "significant" one by chance. Each study has its p-value corrected by Benjamini-Hochberg against the previous tests in the same session. The list travels signed; the client may discard it entirely, but cannot delete a test from it.

### 8.3 Critical review (`lib/analyst/review.ts`)

Deterministic rules, no LLM, over the revalidated plan and the result figures:

- **Normalization:** was the required normalization applied?
- **Chance:** does the effect clear chance by a margin, after multiple-comparison correction?
- **Sample and coverage:** is the sample broad and the coverage sufficient?
- **Spatial scale:** does the result hold when the spatial scale changes?

The outcome is one of three levels, with the reasons shown: **Descriptive**, **Weak association** or **Consistent association**. There is no causal level.

---

## 9. Interface

### 9.1 Three-column layout (`components/chat/ChatApp.tsx`)

| Column | Content |
| :--- | :--- |
| Sidebar (`components/layout/Sidebar.tsx`) | 1. Study sources (full catalog, up to 5); 2. Scope (region and period with a two-handle slider); 3. Operating mode (Simple, Analyst, Scientist); theme and language in the footer; collapsible to an icon rail |
| Centre | Chat with processing collapsed by default (the triage that cleared the question, catalog reading, tools in progress) and results in view; input box with `@` autocomplete for selections |
| Panel (`components/study/StudyPanel.tsx`) | Map, Data, Artifacts and Notebook; rail always visible, width adjustable by dragging, with limits that keep the chat usable |

The layout responds to the actual chat width through Tailwind 4 container queries, not just the window width.

### 9.2 Generative UI

Each tool returns structured data, and `components/tools/registry.tsx` maps the tool name to its component: `triage_verdict` becomes the triage card, `analysis_plan` the editable plan, `rank_by` the ranking, `trend_over_time` the series, `show_on_map` the H3 cell map (MapLibre with the keyless OpenFreeMap basemap and geometry from h3-js), `cross_selections` the intersection table. Drilling into an element runs prebuilt queries, without the LLM (`/api/drilldown`).

### 9.3 Data tab (`components/study/Tabela.tsx`)

- **Grid:** server-side pagination (`/api/tabela`), multi-column sorting and an AND/OR advanced filter.
- **Columns:** choice of visible columns and conditional formatting.
- **Column profile:** fill rate, distinct values, quartiles, histogram and most common values, computed under the current filter.
- **Outputs:** CSV export, "view query" to reproduce outside the app, and pinning to the notebook.

### 9.4 Browser state (`components/study/stores.ts`)

Stores built on `useSyncExternalStore` hold sources, scope, mode, layout, selections and the conversation. The state that defines the study lives in the URL (shareable); the rest lives in `localStorage`, synchronized across tabs through the `storage` event.

---

## 10. Saved selections and crossing by axis

- **Save:** stores the current Data tab filter under a name: source, conditions, region, period, total and data version. The selection is immutable: changing the filter later does not alter it, and the UI distinguishes "saved selection (read-only)" from "temporary filter".
- **Cite:** in the prompt, by name, in quotes or with `@`. Up to 4 per question, case- and accent-insensitive.
- **Revalidate:** the server checks each filter against the catalog with the same rules as the Data tab (`lib/chat/selecoes.ts`).
- **Cross:** `cross_selections` counts each selection over a common axis (ward, H3 cell, month or road segment) and marks the keys present in all of them, which form the intersection (`lib/tools/cross_selections.ts`, `lib/study/selecao.ts`).

Different sources do not share record identifiers. So "being in both" means the same axis key with records in both, and the answer states which axis was used. If the database has changed since the selection was saved, the answer shows the earlier total and the current one.

---

## 11. Security and guardrails

| Threat | Control |
| :--- | :--- |
| Malicious or accidental SQL from the AI | Read-only session, external access disabled and locked, `allowed_directories`, bounded time and rows; tests in `tests/db-guardrails.test.ts` |
| Identifier injection | Identifiers only from fixed maps validated against the catalog; values as parameters |
| Context forged by the client | Session summaries and tests signed with HMAC, valid for 24 h |
| Abuse and cost | Same origin, maximum body size, per-IP limit, daily quota, daily dollar budget read from OpenRouter itself (above it, free models only) |
| Off-topic questions | Scope filter before the main model |
| Numeric hallucination | Numbers in the text checked against tool results |
| Unwarranted causal conclusions | Triage that reframes, review without a causal level, detection of causal terms |
| Personal data | `drop_columns` in the manifests; columns never loaded |
| Secrets | Database read without credentials; `HF_TOKEN` only in GitHub Actions; OpenRouter keys only in the Vercel environment |

---

## 12. Internationalization

The whole site works in Portuguese, English and French:

- **UI text:** the key is the Portuguese text itself (`t("...")`, `m("...")`), with translations in `lib/i18n/en.ts` and `fr.ts`.
- **Consistency:** a test fails if a translation is missing or a key is unused (`scripts/i18n-keys.mjs --missing`).
- **Manifests:** carry titles and descriptions in English and French in the `i18n` block.
- **Catalog search:** strips accents and uses pt/en synonyms, with plural rules for both languages.
- **Model answers:** come out in the page language, with translated confidence levels.
- **Triage evaluation:** has question sets in each language (`eval/questions.en.yml`, `eval/questions.fr.yml`).

---

## 13. Observability and cost

- **Structured JSON events** (`lib/events.ts`):
  - `chat_turn`: latency, models, verdict, tools, queries, tokens, cost, checked and unchecked numbers, causal terms.
  - `feedback`: the user's helpful or not helpful rating.
  - `tool_choice_retry`, `db_version_switch` and `grounding_violation`.
- **Event summary:** `npm run events:summary -- logs.txt` summarizes a log export and exits with code 2 above 80% of the daily budget.
- **`/api/health`:** database origin and version, download time, cold start and a probe query.

---

## 14. Quality: tests and evaluations

| Layer | Tool | Coverage |
| :--- | :--- | :--- |
| Unit (TypeScript) | `node:test` with `--experimental-strip-types`, no database | Triage, plan, presentation, routing, statistics (synthetic effects), review, BH session, database versioning, leases, grounding, i18n, selections, tool retry with a simulated model |
| Database (TypeScript) | `npm run test:db` on Linux, against the built database | Guardrails (write attempts, external access, configuration changes), agent tools, Data tab |
| Ingestion (Python) | pytest | Manifest validation, core (line sampling, lookup), data tests, golden answers |
| Triage (LLM) | `npm run eval` | 34 questions per language, including bad questions with an expected verdict |
| Accuracy (LLM) | `npm run eval:golden -- URL --runs 3` | Numeric answers against golden answers computed in the database itself; pass^k measures consistency across repetitions |
| Studies (LLM) | `scripts/eval-study.mjs` | Full flow: triage, plan, preview and execution |

LLM evaluations run against a deployment and consume the OpenRouter quota; that is why they stay out of CI and run on demand.

---

## 15. CI/CD and operations

| Workflow | Trigger | Purpose |
| :--- | :--- | :--- |
| `ci.yml` | push and PR | Lint, types, unit tests and ingestion tests |
| `phase1-poc.yml` | push | Builds the database on Linux (`spatial` and `h3` extensions) and runs `test:db` |
| `ingest.yml` | lakehouse dispatch, daily cron, manual | Builds, tests and publishes the versioned database |
| `catalogo.yml` | daily cron | Refreshes the portal catalog and commits if it changed |

- **Deploy:** a push to `main` deploys to production on Vercel; other branches produce previews.
- **Data:** a new database version needs no deploy, because instances switch on their own through the pointer.
- **Data rollback:** point `db/current.json` to one of the retained versions.

---

## 16. Repository map

| Path | Content |
| :--- | :--- |
| `app/` | Next.js App Router: page and `/api/*` routes |
| `components/chat/` | Chat application, composer, collapsed processing |
| `components/layout/` | Sidebar and SVG icons |
| `components/study/` | Panel, map, Data tab, selections, catalog, notebook, artifacts, state stores |
| `components/tools/` | One component per tool and the registry |
| `lib/analyst/` | Triage, plan, study, statistics, review, session, routing, presentation |
| `lib/chat/` | Signed context, scope, budget, sources, scope filter, selections, grounding, narration, suggestions |
| `lib/db/` | Database origin and version, locked connection, cache, leases, Study layer |
| `lib/queries/`, `lib/tools/` | Query builders and agent tools |
| `lib/i18n/` | Translations |
| `lib/llm*.ts` | Models, groups, fallback and retry |
| `ingestion/` | Python pipeline: catalog, core, data tests, dictionary, fingerprint, golden answers |
| `catalog/` | Schema, manifests, concepts and normalization maps |
| `db/clean/` | Per-source cleaning SQL |
| `prompts/` | Versioned system prompts (v1 to v5) |
| `eval/` | Questions, expected verdicts and golden answers |
| `scripts/` | Database publication, evaluations, event summary, i18n keys |
| `tests/` | TypeScript tests |
| `docs/` | ADRs, data dictionary, journey studies and interface proposals (in Portuguese) |

---

## 17. Decisions and trade-offs

| Decision | Alternative considered | Reason |
| :--- | :--- | :--- |
| Embedded DuckDB, file downloaded on cold start | MotherDuck; ClickHouse Cloud; database inside the function bundle | Zero cost, spatial extensions, read-only by nature, refresh without deploy (ADR-001) |
| Database served from a public Hugging Face dataset | Vercel Blob (suspended over transfer quota); GitHub Release (a private repository would require a token) | Read without credentials and without a transfer quota; the data is already public and free of personal columns |
| On-demand Study layer | Everything in the curated database | Keeps the main file small; disk with a budget and LRU (ADR-002) |
| Common axes and manifests | Pairwise JOINs | Linear growth with the number of sources |
| Deterministic rules for verdicts and confidence | Let the model decide | Testable, reproducible and independent of model quality |
| Statistics in TypeScript, SQL only aggregates | Tests in SQL | Seeded permutation and tests with synthetic effects |
| Signed context on the client | Server-side session | Stateless functions on Vercel, no extra service |
| In-house component registry | Off-the-shelf chat library | Full control over tool states and fewer dependencies |
| Free models with fallback and retry | One fixed paid model | Zero cost; quality is measured by the evaluations, not assumed |
