[Português](Roadmap_Toronto-Generative-UI.md) | **English** | [Français](Roadmap_Toronto-Generative-UI.fr.md)

# Roadmap — Toronto Generative UI

**Product:** Multi-source analysis platform for Toronto open data, with an AI analyst
**Repository:** `belarmino85/toronto-data-insights`
**Total duration:** 10 weeks (part-time, ~6–10 h/week)
**Version:** 3.0 — aligned with PRD v3.0
**Date:** December 11, 2026

---

## What changed from v2.0

- **Duration from 8 to 10 weeks.** The common-axes core, the Analyst module and the findings feed are new work; squeezing them into 8 weeks would sacrifice rigour, which is what sets the project apart.
- **Order reversed: data before chat.** Events, signals and catalog (Phase 2) are the foundation; the chat (Phase 3) reads the catalog from day one.
- **The Analyst gets three phases of its own:** triage and plan (Phase 4), preview and analytical tools (Phase 5), critical review and statistical rigour (Phase 6).
- **Explicit proof of extensibility** (Phase 7): a 6th dataset is added with a manifest only.
- The evaluation set includes **bad questions** with an expected verdict from Phase 4 onward.

---

## Phase Overview

| Phase | Week | Focus | Main deliverable |
| :--- | :--- | :--- | :--- |
| **Phase 1** | 1 | Foundation + database proof of concept + manifest format | ADR-001 decided; manifest schema; skeleton on Vercel |
| **Phase 2** | 2 | Data core | Manifests for the 5 datasets; `events`, `signals`, `normalizers`; ingestion workflow |
| **Phase 3** | 3 | Chat and fast path | Query tools with components; `describe_catalog`; drill-down |
| **Phase 4** | 4 | Analyst: triage and plan | Verdicts; plan card; presentation criteria; first evaluation |
| **Phase 5** | 5 | Analyst: preview and analytical tools | Sample preview; approval; `co_occurrence`, `lead_lag`, `correlate`, `anomalies` |
| **Phase 6** | 6 | Analyst: critical review and rigour | Review checklist; permutation; Benjamini-Hochberg; confidence levels |
| **Phase 7** | 7 | Findings, area profile and extensibility | Findings feed; area profile; Dig-Once module; 6th dataset by manifest only |
| **Phase 8** | 8 | AI quality, security and performance | `eval` ≥ 90%; `qa`; tested guardrails; latency targets |
| **Phase 9** | 9 | End-to-end automation and documentation | Trigger from the lakehouse; 7 days without failure; README, ADRs, "how to add a dataset" guide |
| **Phase 10** | 10 | Demo and public launch | Demo video; public repository |

---

## Week-by-Week Detail

### Phase 1 — Week 1: Foundation, Database and Manifest Format

**Goal:** Decide the database with real numbers and define the contract every dataset will follow.

**Tasks:**
- Repository structure: `app/`, `components/tools/`, `lib/tools/`, `lib/analyst/`, `lib/queries/`, `catalog/datasets/`, `catalog/maps/`, `db/`, `ingestion/`, `eval/`, `docs/adr/`, `tests/`
- `AGENTS.md`/`CLAUDE.md` with goal, commands and rules ("the database enforces the limits"; "no study without triage and preview")
- Next.js + TypeScript + Tailwind + AI SDK (shadcn/ui and assistant-ui evaluated and dropped); `.env.example` validated at startup
- **Manifest schema** (`catalog/schema.json`) with validation: `space.strategy`, `time`, `dimensions`, `metrics`, `drop_columns`, `coverage_notes`
- **ADR-001 proof of concept:** build a DuckDB file with the source tables + `spatial` and `h3` extensions; measure bundle size and cold start on a Vercel route; if it exceeds the limits, measure MotherDuck Lite
- `docs/adr/001-banco-analitico.md` with the measurements

**Exit criterion:** ADR-001 committed; sample manifest validating against the schema; health route on Vercel responding.

---

### Phase 2 — Week 2: Data Core

**Goal:** All datasets linked to the common axes, generated automatically from the manifests.

**Tasks:**
- Manifests for the 5 datasets (with `drop_columns` for the `road_resurfacing` contacts)
- Source-specific SQL cleaning: latest permit revision; numeric declared cost; valid road-cut dates; `client_group`; `condition_class`
- Generic generator from the manifest:
  - `events` (H3 res. 9, ward, `centreline_id`, `t_start`, `t_end`)
  - `signals` (cell × month × dataset × metric × dimension)
  - `catalog_datasets` with measured spatial and temporal coverage
  - schema comments in Portuguese
- `normalizers`: area, road km (from `toronto_centreline`) and address points per cell and ward
- Data tests derived from the manifest (column contract, minimum coverage, non-empty signals)
- Workflow `.github/workflows/ingest.yml`: `repository_dispatch` + cron `23 14 * * *` + manual; skips when `status.json` has not changed; issue on failure

**Exit criterion:** A manual run builds the full core and passes the tests; measured coverage matches the PRD (≥ 94% permits, ≥ 99% cuts). Measured on 12/11/2026: permits 91.0% (the 94% referred to raw rows, including revisions; the difference is documented in the manifest) and cuts 99.35%.

---

### Phase 3 — Week 3: Chat and Fast Path

**Goal:** Direct queries answered with components, on top of the core.

**Tasks:**
- `/api/chat` with `streamText`, `:free` models with fallback and a model selector; system prompt in `prompts/v1/`
- `describe_catalog`: reads `catalog_datasets` and comments (sources, axes, metrics, caveats)
- Tools with a zod schema, enums generated from the catalog, a prebuilt query and a component of the same name: `rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`, `run_query` (plan B), `suggest_next_steps`
- `/api/drilldown` without LLM
- Locked DuckDB session (read-only, no external access, limits)

**Exit criterion:** Direct-query questions from the evaluation set answer with the right component. Measured on 12/12/2026 in production (`eval/direct_questions.yml`, `node scripts/eval-chat.mjs`): 12/12 with the expected tool and dataset, no tool errors and no causal language; total time per question with a median of 11.6 s and p90 of 16.3 s (free model, several tool calls per answer). OpenRouter accepts at most 3 models in its native fallback: models 001 to 003 go there and the app tries 004 if the group fails before streaming. Pending for Phase 4: models still narrate before calling tools despite the prompt.

---

### Phase 4 — Week 4: Analyst — Triage and Plan

**Goal:** The AI critically assesses the question before any heavy work.

**Tasks:**
- `lib/analyst/triage.ts`: the PRD checklist (section 8.2) with **deterministic rules from the catalog** (data exists, spatial and temporal overlap, granularity, coverage, estimated minimum sample) + classification of the question type and plausible mechanism by the LLM
- `triage_verdict` components (answer directly, reframe with alternative buttons, infeasible with what is missing) and `analysis_plan`
- `lib/analyst/presentation.ts`: presentation form rules (PRD section 8.6) validating and correcting the model's proposal
- `eval/questions.yml` with at least 30 questions (half bad or infeasible, half legitimate) and expected verdict
- `npm run eval` measuring triage verdicts and tool choice

**Exit criterion:** Triage ≥ 80% correct in both groups (final target of 90% in Phase 8); plan shown for every question classified as a study. Measured on 12/12/2026 in production (`npm run eval`, 32 questions, free model): 32/32 in the final round (legitimate 15/15, bad 17/17), plan shown for all 6 study questions, no causal text; median of 19 s per question. There were four rounds: 22, 19, 25 and 29 correct before the rule fixes (details in the commits). What changed in the design during the phase:
- triage is the first step of every question, enforced by the server (`prepareStep`), and the plan is mandatory after a "study" verdict;
- the model only classifies; missing items are split into sources and columns, and what would be needed to prove cause or blame does not count;
- in a study, a missing column becomes a warning; a missing source is infeasible; judging companies prevails and becomes reframe;
- an invented field name comes back as an error listing the valid names, so the model can correct it;
- ingestion measures the coverage of each dimension and of the new `attributes` field in the manifests (builder: 5.4% of permits).
A round of 32 questions uses up the per-IP limit window (30 in 10 minutes): the direct-question evaluation must wait for the window. The 12 Phase 3 direct questions remain 12/12, but mandatory triage costs one more step: the median rose from 11.6 s to about 18 s. Candidate for Phase 8: rules-only triage (no model call) when the question shows no sign of being a study.

---

### Phase 5 — Week 5: Analyst — Preview and Analytical Tools

**Goal:** Show the shape of the result on a sample before spending resources, and have the crossing methods.

**Tasks:**
- Analytical tools over `events`/`signals`: `co_occurrence`, `lead_lag`, `correlate`, `anomalies`
- Tests with **synthetic data with a known effect** (a planted effect must be found; pure noise must not)
- Sampling strategies (spatial, temporal, seeded random) and a component marked "PREVIEW"
- Cost estimate (rows, time, LLM calls) from the catalog
- Approval flow: Run full / Adjust plan / Cancel buttons; approved budget verified on the server
- Result cache per (plan, data version)

**Exit criterion:** The question "do road cuts happen on recently resurfaced roads more than chance explains?" goes through triage → plan → preview → approval → execution. Verified on 12/12/2026 in production, through the UI (Generate preview and Run full buttons) and through `scripts/eval-study.mjs`. In the script's final round, 5 of the 6 study questions in `eval/questions.yml` went through the whole flow; the sixth (q15) got no answer from the model in the chat and passed when repeated. Previews and full runs take 0.2 to 1.8 s. On the criterion question, by H3 cell with a 2-year window: 33,356 pairs against 33,698 expected by chance, ratio 0.99, within the chance range (0.989 to 1.01); the level stays Descriptive until the Phase 6 critical review. Decisions made during the phase (details in the PRD, sections 8.4, 8.8 and 8.9):
- the methods run on the server through buttons, not as model tools; preview and execution make no model calls;
- SQL only aggregates `signals`; the statistics run in pure functions with a fixed seed, tested with a planted effect and with pure noise;
- the sample draws spatial units, not events;
- the server rebuilds the plan and refuses to run if the approved cost changed;
- new plan rules: co-occurrence within the same cell, lag only with a monthly series, normalization only where units are compared with each other.

---

### Phase 6 — Week 6: Analyst — Critical Review and Rigour

**Goal:** No result reaches the user without a technical review.

**Tasks:**
- `lib/analyst/review.ts`: deterministic checks (minimum sample, chance expectation, normalization, seasonality, artifacts, Simpson, coverage)
- Permutation for the chance expectation; Benjamini-Hochberg when there are multiple tests
- A second LLM call in a reviewer role (receives plan, figures and checklist; returns approval, downgrade or block with a reason)
- Confidence levels (Descriptive, Weak association, Consistent association) and a causal-language filter
- Study result component: effect chart, method, SQL, sample, caveats, confidence level
- Reproducible record of each study (question, plan, SQL, seed, data version)

**Exit criterion:** Studies with a planted synthetic effect come out as "Consistent association"; studies on noise come out as "Descriptive" or blocked.

---

### Phase 7 — Week 7: Findings, Area Profile and Extensibility

**Goal:** The platform searches on its own, lets users navigate the territory and proves it accepts new sources without code.

**Tasks:**
- Findings job in the ingestion (PRD section 9) with critical review and a `findings` table
- Findings feed (page without LLM) with a "dig deeper in chat" button
- Area profile: search by address, street or ward; signals from every source on a timeline and a map; "study this place" button
- Dig-Once module: tools and discovery rules for cuts × resurfacing
- **Proof of extensibility:** add a 6th dataset (`road_restrictions` or `climate_daily_toronto`) **with a manifest only** and show a new crossing in the chat without changing code

**Exit criterion:** Feed with reviewed findings (or a record that none passed); 6th dataset crossable in the same ingestion.

---

### Phase 8 — Week 8: AI Quality, Security and Performance

**Goal:** Ensure answer quality, security and speed.

**Tasks:**
- `npm test` (no LLM) in CI on every push
- `npm run eval`: 90% target on triage and tool choice; rank free models by the result
- `npm run qa`: full conversations, including a user who insists on a bad question
- Negative tests with synthetic malicious SQL (`COPY`, `ATTACH`, `read_csv('http...')`, `INSTALL`, multiple statements) and attempts to skip approval
- Measure latencies against the PRD targets; WCAG 2.2 AA accessibility

**Exit criterion:** Evaluation, guardrail and latency targets met or deviations recorded.

---

### Phase 9 — Week 9: End-to-End Automation and Documentation

**Goal:** The system runs on its own and the repository explains itself.

**Tasks:**
- Step in the `daily_pipeline.yml` of `toronto-infrastructure-lakehouse` sending `repository_dispatch` (minimum-scope token)
- Monitor 7 days of ingestion and findings without failure
- `docs/como-adicionar-um-dataset.md` (step-by-step manifest)
- `docs/analista.md` (flow, criteria, confidence levels, examples of declined questions)
- Final README, ADRs (database, common axes, tool pattern, Analyst), diagram

**Exit criterion:** 7 days without failure; complete documentation.

---

### Phase 10 — Week 10: Demo and Public Launch

**Goal:** Project ready for public use and reading.

**Tasks:**
- 3-minute video showing: a bad question being reframed; a study with plan, preview, approval and reviewed result; a finding from the feed; a street's area profile; the 6th dataset added by manifest
- Demo GIF in the README
- Public repository, with the revised README and README_HOW_IT_WORKS

**Exit criterion:** Project finished, documented and public.

---

## Interface track: study desk

Full proposal in [`docs/proposta-mesa-de-estudo.md`](docs/proposta-mesa-de-estudo.md) (in Portuguese). The centre of the screen becomes a study with up to 5 sources, a common scope (region and period), a tabbed panel (map, artifacts, notebook) and a filterable catalog of the 557 datasets. It runs in parallel with the Analyst phases and changes neither the database nor the language rules.

| Phase | Delivery | Status |
| :--- | :--- | :--- |
| **M1** | Common scope applied to the tools and the URL; notebook with pin and export; dark theme by default with toggle | done (b728a5a): scope in `lib/chat/recorte.ts`, notebook in `lib/notebook.ts` and `components/study/` |
| **M2** | Slots for up to 5 sources; tools and prompt restricted to the selection; source sheet; sources suggested by the question | done (138871a): selection in `lib/chat/fontes.ts` and `GET /api/fontes`; suggestion terms in the manifests' `keywords` field |
| **M3** | Study map with layers; artifacts manipulable through `/api/query` | done (df4c8a1): tabbed panel (Map, Artifacts, Notebook); layers by ward for the scope period (`/api/estudo/camadas`), clicking the map or the table narrows the region; artifacts stored in the browser, edited without the model, follow the scope and pin snapshots to the notebook |
| **M4** | Full catalog with daily metadata, filters, lenses and an inclusion queue | done (c04d6f7): daily `catalogo.yml` routine writes `public/catalogo.json` (557 datasets, 71 ready to cross, 290 KB) and commits only when something changes; search in Portuguese, lenses, facets with counts, removable tags and an empty-result hint; the sheet separates portal refresh from covered period; inclusion requests in the private Blob (`/api/pedidos`, dataset and time only) |
| **M5** | Exportable study; database as one file per dataset, opened by selection | done: data (ba7858c), 119 Study layer sources loaded on demand as views, see [ADR-002](docs/adr/002-fontes-study-sob-demanda.md); notebook export as a self-contained HTML report, ready to print to PDF (A4, cover, table of contents, simple charts, repeated table headers, caveats and optional query). The signed link was dropped on 12/13/2026 by the user's decision: export covers sharing without storing studies on the server |

**Raw data exploration, Data tab (decided on 12/13/2026).** Records from the study sources in a read-only grid. Users never write SQL: an advanced filter (conditions by column type, in AND/OR groups) edits a spec, and the server builds the query on the locked database, with values as parameters. Long texts are truncated in the grid; the CSV carries the full text.

| Stage | Delivery | Status |
| :--- | :--- | :--- |
| **D1** | Grid with chosen and reordered columns, advanced filter (up to 3 group levels and 30 conditions), sorting by up to 3 columns, pages of 100, scope from the top bar via the common axes, CSV of up to 10 thousand rows, visible generated query; "i" for the source and each column with dictionary and profile under the filter (fill rate, distinct values, quartiles, histogram, clickable most common values) | done (678ccca): `lib/queries/tabela.ts`, `POST /api/tabela`, `components/study/Tabela.tsx`; database tests on every curated source and one Study source (hundreds of queries in 7 s in CI) |
| **D2** | Column descriptions for automatic sources from the portal dictionary (daily catalog routine); conditional formatting (scale, bar, rule-based highlight, with whole-column limits); record sheet with "view on map"; count by column as an artifact; pin the view to the notebook | done (fff49c5): `public/dicionario.json` with notes for 90 of the 127 automatic sources (2,529 columns), shown as unreviewed portal notes; formatting in `lib/study/formatacao.ts` (scale, bar from zero, diverging, highlight); record sheet with map and ward scope; count by column only when the structured query reproduces the same filter (AND conditions) |
| **D3** | Assistant that fills in the advanced filter, in Portuguese, English and French (the model returns the spec, the user reviews the conditions before applying) | done (12/13/2026): "Describe the filter" box in the advanced filter, `POST /api/tabela/assistente`, prompt and validation in `lib/queries/filtro_assistente.ts`. The model sees only column names, types, descriptions and known values, never records or SQL; every condition and sort goes through spec validation, anything that does not validate is discarded and listed; the suggested sort only applies on apply. Counts toward the daily question quota |

**Hybrid data access (decided on 12/12/2026).** The app does not query the city catalog on every question: crossings, normalization, aggregations and the Analyst stay in the locked database, built from the lakehouse on Hugging Face. From the catalog directly (public CKAN API) come only (1) the metadata of the 557 datasets, read once a day by a GitHub Actions routine and written to a static JSON (phase M4), and (2) descriptive reads of not-yet-ingested datasets (count, sample for the sheet), done in code outside the database, with cache and row limit. Reasons: the API neither crosses sources nor computes the common axes, does not guarantee removal of personal data, depends on the site's availability and would make results irreproducible; the local database answers in milliseconds and the cost stays at zero.

**Study data in the lakehouse, loaded on demand (decided and deployed on 12/12/2026, lakehouse and app).** All study data lives in the Hugging Face lakehouse. The app keeps the curated database in a versioned DuckDB file (now in a public Hugging Face dataset; see ADR-001, A3) (5 sources, reviewed dictionary, data tests) and loads on demand the Study layer sources chosen in the study, as views over files downloaded to the function's disk, locked before any AI SQL ([ADR-002](docs/adr/002-fontes-study-sob-demanda.md)). Measured on Vercel (iad1): 5 files totalling 344 MB in 2.6 s with about 200 MB of memory; in-memory tables or a file in `/tmp` do not fit the worst case. Lakehouse status (`toronto-infrastructure-lakehouse`, PRs 1 to 12, checked on 12/12/2026):

- **Catalog:** from 57 to 127 entries (70 new ones, among datasets and files per period or layer), chosen for being active, having at least 1,000 rows and a crossing axis verified column by column. Includes water, road, cycling and pedestrian networks, road safety, street furniture, TTC delays, facilities, public safety, inspections, SolarTO, lot boundaries, zoning (10 layers), neighbourhood profiles (4 censuses), municipal enforcement and fire incidents (12 periods). Published size: Silver 738 MB (127 files), snapshots and Gold 51 MB, Study layer 841 MB (128 files).
- **Refresh:** the existing pipeline runs three times a day (03:47, 12:47 and 21:17 UTC) and only reprocesses what changed at the source (hash); each dataset has a check interval based on its declared frequency. Actions usage: about 3 minutes per full run, well within the 2,000 free monthly minutes.
- **Study layer (automatic enrichment):** a new pipeline step that generates `study/<dataset>.parquet` and `study/manifest.json` for the datasets that changed. It adds lat/lon, H3 res. 9, ward (25 wards, from the most frequent official address in the cell or from the source column, discarding numbers from the old 44-ward model) and period (month or year from the date column, including dates stored as text). It removes contacts and personal identification, which Silver keeps by the maintainer's decision. Tests before publishing: coordinates in Toronto, ward between 01 and 25, no personal column.
- **Text geocoding, using only official lakehouse references:** address (number and street standardized against `address_points`), address or intersection identifier (`geo_id`), official place name (TTC stations, with aliases), intersection ("STREET A AND STREET B", only when the pair points to a single location) and converted MTM coordinates. Coverage: Committee of Adjustment 91 to 98%, development applications 99%, enforcement 96 to 98%, permits 87 to 91%, business licences 73%, TTC delays 65 to 82%.
- **Known limitations:** fire incidents since 2018 with 37 to 47% coordinates in the source itself; TTC turnbacks and garages without an official reference; inventory datasets without an occurrence date (46 of 127, useful as a current snapshot); beaches and weather with ward in about 40% (lakeside points); 13 datasets with no location at all, which only cross by time (among them `building_violations`, `wys_stationary_monthly`, `capital_projects` and `development_charge_revenues`); `building_violations` with dates from 1970-12, probably an empty date read as 1970, to be handled with a date-range test.
- **In the app (M5, done on 12/12/2026):** `study/manifest.json` is the manifest for the automatic sources (validated: name in `[a-z0-9_]`, file `study/<name>.parquet`); the app's manifests still govern the 5 curated ones. Ward for the curated sources compared with the Study layer: 96.2% (permits) to 100% (bridges) identical, no reason to change the method. Without chosen sources, the chat uses only the curated ones; the selector has search and groups. Pending: automatic sources without a reviewed column dictionary; a single metric (`registros`); lines (roads, sidewalks, networks) enter as points, without the cells they cross.

---

## Requirement: languages (decided on 12/13/2026)

Brazilian Portuguese remains the default language until further decision. Because the data is Canadian, the site must also work fully in English and French, Canada's official languages. "Fully" means:

- Interface: texts, labels, notices, error messages and help.
- AI answers, triage, plan and critical review in the chosen language. The rule against causal language applies in all three languages, with the Descriptive, Weak association and Consistent association levels translated.
- Catalog: source titles and descriptions and the column dictionary. The portal already documents in English; French and Portuguese need a reviewed translation, flagged as such.
- Formats: numbers, dates and currency according to the language (pt-BR, en-CA, fr-CA).
- Exported report, CSV and notebook.
- Evaluation: the `eval/` questions also in English and French.

### L1: language foundation (done on 12/13/2026)

- Routes: `/` in Portuguese, `/en` and `/fr`; `/pt` redirects to `/`; any other prefix returns 404. Language selector at the top, which keeps the scope and sources in the URL.
- Dictionary in `lib/i18n/` with the Portuguese text as the key (`t("...")`, `tr(lang, "...")`, `m("...")` for texts stored in constants). Canadian English and French, 719 keys each.
- Test `tests/i18n.test.ts` (in `npm run test:unit`): every key in the code has a translation in both languages, with the same variables, and no key is left over.
- Whole interface translated: chat, study panel (map, data, artifacts, notebook), catalog, tool cards, advanced filter, conditional formatting, record sheet.
- Number and date formats per language (pt-BR, en-CA, fr-CA), including the HTML report and the notebook Markdown.
- Error messages from `/api/*` routes in the page language (`x-lang` header or the Referer path).
- Chat: the model answers in the page language, with translated evidence levels and the same ban on causal language. Fixed answers (greeting, off-topic, starter suggestions) translated. The scope filter recognizes terms and greetings in English and French.

### L2: server texts, catalog, search and evaluation (done on 12/13/2026)

- Tools and Analyst receive the page language (`buildTools(catalog, lang)`, `evaluateTriage(..., lang)`, `buildPlan(..., lang)`, `runStudy(..., { lang })`, `buildSpecQuery(..., { lang })`, `suggestNext(..., lang)`): caveats, details and triage summary, the "Here is what I understood" sheet, requirements, plan (method, unit, sample, corrections, risks), presentation rules, study caveats and warnings, structured query labels and treatments and next-step suggestions come out in English or French. What goes only to the model (tool descriptions, the `next` instruction) stays in Portuguese.
- Errors shown to the user extend `I18nError` (`TableError`, `SpecError`, `PlanError`, `StudyError`, `CatalogError`): `message` in Portuguese for the model and logs, `in(lang)` in the route.
- Catalog: `i18n` block (en, fr) in the manifests, validated by `catalog/schema.json` and by `ingestion/catalog.py` (same columns, values and number of caveats); concept titles in `catalog/concepts.yml` (`i18n` column in `catalog_concepts`). `localizeCatalog(catalog, lang)` applies the translations; Study layer sources get generated texts in all three languages. New texts only reach production after the database is rebuilt (ingestion workflow); until then, the catalog appears in Portuguese.
- Search: source suggestion terms combine the `keywords` of all three languages; the portal catalog search understands French synonyms and English plurals.
- Detection of causal, forecast and association questions (the triage safety net) in English and French.
- Evaluation: `eval/questions.en.yml` and `eval/questions.fr.yml` (the same 34 questions and verdicts); `npm run eval -- --lang en|fr`.

Still open:

- Titles of the automatic Study layer sources come from the lakehouse manifest, in Portuguese only. Translating them requires English and French titles in the manifest published by `toronto-infrastructure-lakehouse`.
- The portal catalog (`public/catalogo.json`, 557 items) stays in English, the source language, in all three versions.

New code must route every interface text through the dictionary and every number or date through the language formatters.

## Next steps after v1 (v1.1)

- `forecast` and `explain_change`
- Permit Audit and Bridge Preservation modules on the same core
- Neighbourhood and ward boundaries published in the lakehouse (exploration by neighbourhood)
- New datasets by manifest: traffic, weather, enforcement, development pipeline, Committee of Adjustment
- Persistent chat quotas on Upstash Redis (free plan): daily quota per session and per IP shared across instances, replacing the in-memory count in `lib/chat/budget.ts` (see `docs/estudo-jornada-custo-guardrails.md`, section 9; requires an ADR, since it is a new external service)

---

## Schedule Risks

| Risk | Probability | Impact | Mitigation |
| :--- | :--- | :--- | :--- |
| H3 and generic event generation more laborious than expected | Medium | High | Start with the 2 Dig-Once datasets; generalize later |
| Triage with free models below target | Medium | High | Deterministic rules do most of the work; expand `eval`; switch model |
| Statistical rigour delaying visible deliveries | Medium | Medium | Phases 4–6 deliver usable components every week |
| Database option A does not fit on Vercel | Medium | Medium | MotherDuck with the same SQL |
| Unstable free models | High | Medium | Automatic fallback; `eval` re-run |

---

## Completion Criteria

1. Ingestion and findings run on their own, triggered by the lakehouse, for 7 days without failure.
2. The core (catalog, events, signals, normalizers) covers the 5 datasets and a 6th one added by manifest only.
3. The Analyst runs the full flow (triage, plan, preview, approval, execution, review, presentation) and reaches ≥ 90% on the triage evaluation.
4. The findings feed, the area profile and the Dig-Once module work.
5. The security and approval guardrails are covered by tests.
6. The app is on Vercel; the documentation explains how to add a dataset.
7. The repository is public, with the documentation of how it works.
