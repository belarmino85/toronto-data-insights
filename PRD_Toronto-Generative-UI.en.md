[Português](PRD_Toronto-Generative-UI.md) | **English** | [Français](PRD_Toronto-Generative-UI.fr.md)

# PRD — Toronto Generative UI

**Product:** Multi-source analysis platform for Toronto open data, with an AI analyst
**Repository:** `belarmino85/toronto-data-insights`
**Data source:** `belarminodrive/toronto-infrastructure-lakehouse` (Hugging Face, public), published by the `toronto-infrastructure-lakehouse` repository
**Status:** v3.0 — extensible crossing platform and Analyst module
**Date:** December 11, 2026

---

## 0. Version history

| Version | Focus | What changed |
| :--- | :--- | :--- |
| v1.0 | Chat that generates SQL | Initial version |
| v2.0 | Generative UI | One component per tool, guardrails in the database, drill-down without LLM, questions validated against the real data |
| **v3.0** | **Crossing platform** | **Common axes** (space, time, asset) instead of pairwise crossings; **one manifest per dataset** (adding a source requires no new code); **analytical tools** (co-occurrence, lag, correlation, anomalies); **Analyst module**, which assesses the question, proposes a plan, shows a sample preview and only then runs the full study; **critical review** of results; **findings feed**; thematic modules as lenses |

Decisions carried over from v2.0: zero cost (ADR-001, section 10.1), the "one React component per tool" pattern (reference: open project `ErickWendel/clickhouse-steam-genui`), limits enforced by the database rather than the prompt, drill-down without LLM, self-documenting schema.

---

## 1. Overview

Toronto Generative UI is a **platform for crossing municipal data sources and discovering relationships between them** using AI. Users converse in natural language; the platform answers with interactive visual components and, when the question calls for a study, runs that study the way a data analyst would: first it checks whether the question makes sense and whether the data can answer it, then it proposes a plan, shows a preview on a sample, and only then spends resources on the full analysis.

Three ideas underpin the product:

1. **Every dataset is linked once to common axes** (space, time and urban asset). From then on, any dataset can be crossed with any other, including datasets that do not exist yet. Adding a source means writing a manifest.
2. **The AI does not trust the question.** An Analyst module performs technical triage, declines or reframes poorly formed questions, downgrades causal claims to associations and requires statistical evidence before presenting a "finding".
3. **The platform also searches on its own.** On every data refresh, a job looks for co-occurrences, lags and anomalies among the signals and publishes the strongest ones, already reviewed, in a findings feed.

The datasets come from the Toronto lakehouse published on Hugging Face (silver and gold layers, refreshed up to 3 times a day). This project is **Block 4** of the Toronto suite, after portal extraction and the lakehouse.

---

## 2. Goals

| Goal | Success metric |
| :--- | :--- |
| Extensibility | A 6th dataset enters the catalog and becomes crossable with the previous 5 **with a manifest only**, no new crossing code |
| Reliable triage | On the question evaluation set (section 8.7), the Analyst gives the expected verdict on ≥ 90% of poorly formed or infeasible questions and ≥ 90% of legitimate ones |
| Resource economy | Every full study is preceded by a sample preview; no full study runs without user approval |
| Rigour | Every published finding goes through the critical review (section 8.5) and shows method, SQL, sample size and caveats |
| Fast answers | Direct-query questions (fast path) answer in < 10 s at p50 |
| Exploration at no AI cost | Drill-down and area profile answer in < 500 ms, without an LLM call |
| Automatic refresh | Database refreshed within 2 h of each lakehouse publication; 7 consecutive days without failure |
| Zero cost | Vercel Hobby + DuckDB + Hugging Face + GitHub Actions + OpenRouter (`:free` models) |

---

## 3. Target audience

- Data analysts and scientists who need to cross municipal sources with statistical rigour
- Urban infrastructure, planning and utility professionals
- Lay users, who will ask vague or poorly formed questions and need to be guided

---

## 4. Scope

### In scope (v1)

- Data core with common axes, manifest catalog, event and signal tables (section 6)
- The 5 main datasets + georeference tables + 1 additional dataset added by manifest only, as proof of extensibility
- Chat (Next.js, AI SDK, OpenRouter) with a fast path (prebuilt queries) and a study path (Analyst)
- Analyst module: triage, plan, sample preview, approval, execution, critical review and choice of presentation form
- Analytical tools: `co_occurrence`, `lead_lag`, `correlate`, `anomalies`
- Findings feed generated on every ingestion
- Area profile (H3 cell, street or ward) with signals from all sources
- Dig-Once thematic module as the first "lens"
- Drill-down without LLM, CSV/GeoJSON export
- Tests without LLM, model and triage evaluation, conversation QA

### Out of scope (v1)

- Forecasts (`forecast`) and change explanation (`explain_change`): v1.1
- Permit Audit and Bridge Preservation modules: v1.1 (the core already supports them)
- Authentication, email alerts, writing to the database or to Hugging Face
- Voice (the Portuguese, English and French interface was added later; see Roadmap, L1 and L2)
- Trained machine learning models

---

## 5. Architecture

```
Hugging Face (lakehouse: silver/gold Parquet)
        │  repository_dispatch on publish + safety cron
        ▼
┌──────────────────────────── Ingestion (GitHub Actions) ───────────────────────────┐
│ catalog/datasets/*.yml ──► ELT load ──► cleaning ──► events ──► signals           │
│                                                     (H3, ward, segment, month)    │
│                       data tests ──► findings job ──► critical review             │
└───────────────────────────────────────────┬───────────────────────────────────────┘
                                            ▼
                                Analytical database (ADR-001)
                  catalog · events · signals · findings · schema comments
                                            │
          ┌─────────────────────────────────┼──────────────────────────────┐
          ▼                                 ▼                              ▼
   /api/chat (agent)                /api/drilldown              Area profile /
   ├─ fast path:                    prebuilt queries,           findings feed
   │  rank_by, trend_over_time,     no LLM                      (pages, no LLM)
   │  show_on_map, kpi_summary
   └─ study path: Analyst
      triage ─► plan ─► sample preview ─► approval ─► execution ─► critical review
          │                                                              │
          └──────────── analytical tools over events/signals ◄───────────┘
                                            ▼
     component registry: each tool result ─► React component of the same name
```

---

## 6. Data Core: Common Axes, Catalog, Events and Signals

### 6.1 Why common axes

Crossing datasets pairwise does not scale: 10 datasets make 45 pairs, 30 make 435, and the chat never finds a crossing nobody wrote. In v3, **each dataset is linked only once** to three shared axes. Any two datasets can be crossed because both speak the same "language" of space and time.

| Axis | Units | How sources link |
| :--- | :--- | :--- |
| **Space** | H3 resolution 9 cell (about 0.1 km²) as the main unit; ward; neighbourhood (once the lakehouse publishes the boundaries); road segment (`centreline_id`) | Point: the cell containing it. Line: every cell it crosses. `geo_id`: via `address_points.address_point_id` or `intersection_file.intersection_id` |
| **Time** | Day; month; interval (start and end) | Each source declares its main date and, if any, its end (e.g. road cut from `proposed_from_date` to `proposed_to_date`) |
| **Urban asset** | Road segment, bridge, property (address point) | When a key or proximity rule is defined in the manifest |

Normalizers also live in the core, because correlations between raw counts mislead (larger wards have more of everything): cell or ward area, road kilometres per cell (from `toronto_centreline`) and number of address points per cell (from `address_points`).

### 6.2 Dataset manifest

Each source is described by a file in `catalog/datasets/<name>.yml`. Example:

```yaml
name: utility_cut_permits
title_pt: Licenças de corte de vala (concessionárias)
source: hf://datasets/belarminodrive/toronto-infrastructure-lakehouse/silver/utility_cut_permits.parquet
grain: uma linha por licença
id: permit_number
space:
  strategy: geo_id_lookup          # point | line | geo_id_lookup | none
  key: geo_id
  lookups: [address_points.address_point_id, intersection_file.intersection_id]
time:
  start: proposed_from_date
  end: proposed_to_date
  valid_range: [2000-01-01, today+5y]
dimensions:
  client_group: { from: client_name, map: catalog/maps/utility_clients.yml }
  installation_type: installation_type_desc
  status: permit_status
metrics:
  cuts: count(*)
  cut_days: sum(date_diff('day', start, end))
drop_columns: []
coverage_notes:
  - "~99% das licenças localizadas (65% por endereço, 34% por interseção)"
  - "Datas até o ano 9960 existem na fonte e são descartadas"
refresh: semanal (observado às quartas, ~03:38 UTC)
```

From the manifest, ingestion automatically generates the event and signal rows, the schema comments and the coverage tests. The agent reads the catalog through the `describe_catalog` tool. **Adding a dataset means writing a manifest** and, if needed, a source-specific SQL cleaning file.

### 6.3 Core tables

| Table | Grain | Content |
| :--- | :--- | :--- |
| `catalog_datasets` | 1 per dataset | Manifest content, row count, measured spatial and temporal coverage, last refresh date |
| `events` | 1 per source record | `dataset`, `event_id`, `located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`, `t_start`, `t_end`, `time_grain`; attributes and dimensions stay in the source table, linked by `event_id` |
| `event_cells` | line event × cell | H3 cells crossed by lines (resurfacing, road centrelines) and the metres in each |
| `signals` | unit (H3 cell, ward or city) × period × dataset × metric × dimension | Aggregated value; basis for correlation, anomalies and lag. Only totals at H3 cell level; dimensions at ward and city level (size control) |
| `normalizers` | cell and ward | Area (km²), road km (only road classes from `toronto_centreline`), address points |
| `findings` | 1 per finding | See section 9 |

The already-published gold marts (`mart_dig_once`, `mart_permit_audit`, `mart_bridge_preservation`) remain available for the thematic modules.

### 6.4 v1 datasets

Counts verified on 12/11/2026.

| Dataset | Rows | Space | Time | Quality notes |
| :--- | ---: | :--- | :--- | :--- |
| `building_permits_active` | 185,222 (164,331 distinct permits) | `geo_id` → address point (94% of raw rows; 91.0% of permits after keeping the latest revision) | `application_date`, `issued_date` | **Keep only the latest revision** of each permit. `est_const_cost` is text with invalid values and is a declared value, not an actual cost. Builder filled in only 5.7% |
| `utility_cut_permits` | 88,927 | `geo_id` → address (65%) or intersection (34%) | `proposed_from_date` to `proposed_to_date` | Absurd dates (up to 9960). `client_name` grouped into `client_group` |
| `road_resurfacing` | 1,588 | Line (MultiLineString) | `start_year` (no monthly date) | **Do not load** `contact_name` and `contact_email` |
| `bridge_structures` | 1,829 | Point | `last_insp`, `next_insp` | `condition` with 27 variants → `condition_class` |
| `capital_projects` | 46 | **None** | `target_award_year` | Enters the catalog with `space.strategy: none`: temporal or textual crossings only |
| `address_points`, `intersection_file`, `toronto_centreline` | — | — | — | Georeference and normalizer tables |
| 6th dataset (proof of extensibility) | — | — | — | Candidates: `road_restrictions` (daily), `climate_daily_toronto`, `building_violations`, `traffic_volumes_midblock_summary` |

Known gap: neighbourhood (158) and ward boundaries are not published in the lakehouse. Ward comes from `address_points`; neighbourhood depends on adding `neighbourhoods` to the lakehouse.

---

## 7. User Experience: Two Paths

| Path | When | How |
| :--- | :--- | :--- |
| **Fast** | Direct query on one or two sources, no inference ("how many Enbridge cuts in Ward 10 this year?") | Prebuilt tools (`rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`) or `run_query`. Immediate answer |
| **Study** | Relationship between sources, pattern, cause, comparison with chance, forecast ("do road cuts damage recently resurfaced roads?") | Analyst module (section 8): triage, plan, preview, approval, execution, critical review |

Choosing between paths is the first step of triage. When in doubt, the Analyst prefers the study path with a cheap preview over a misleading quick answer.

Other exploration modes, all without LLM:
- **Area profile:** search by address, street or ward; shows every signal from every source in that area, on a timeline and a map, with a "study this place" button that opens the chat with the context.
- **Findings feed:** automatically generated cards (section 9), each with a "dig deeper in chat" button.
- **Thematic modules (lenses):** Dig-Once in v1; Permit Audit and Bridge Preservation in v1.1. Each module is a set of tools, screens and discovery rules on top of the same core.

---

## 8. Analyst Module

The Analyst is the role the AI takes on when a question requires a study. It exists because users ask vague questions, causal questions without basis, or questions the data cannot support, and because a language model left unchecked always finds "some correlation". **No heavy study runs without going through triage and preview.**

### 8.1 Flow

```
question
   │
   ▼
1. TRIAGE ──► verdict: answer directly │ reframe │ infeasible │ study
   │ (study)
   ▼
2. ANALYSIS PLAN ──► hypothesis, data, unit, method, presentation, estimated cost, risks
   │
   ▼
3. SAMPLE PREVIEW ──► same chart, sample data, marked "PREVIEW"
   │
   ▼
4. USER APPROVAL ──► run full │ adjust plan │ cancel
   │
   ▼
5. FULL EXECUTION ──► within the approved budget
   │
   ▼
6. CRITICAL REVIEW ──► technical checklist; may downgrade or block the conclusion
   │
   ▼
7. PRESENTATION ──► component chosen by the criteria in section 8.6 + method + caveats
```

### 8.2 Step 1 — Triage

Triage is cheap: it uses only the catalog (`catalog_datasets`) and metadata, never scans data. It answers a checklist and issues a verdict.

| Criterion | Question the Analyst asks | Failing example |
| :--- | :--- | :--- |
| Question type | Is it a lookup, comparison, association, causal or forecast? | "Do bridges cause road cuts?" is causal: downgrade to association or decline |
| Plausible mechanism | Is there a physical, operational or economic reason for the two things to be related? | "Do trees explain permit costs?" without a mechanism: reframe or decline |
| Data exists | Are the required columns and sources in the catalog? | "Cost per m²": permits have no floor area → infeasible; suggest what to change |
| Spatial overlap | Do the sources cover the same area? | A source without location (`capital_projects`) cannot enter a spatial crossing |
| Temporal overlap | Do the periods overlap enough? | Traffic counts from 1995–1999 × road cuts from 2024+ → infeasible |
| Compatible granularity | Do the space and time units match? | Resurfacing only has a start year: it cannot support monthly analysis |
| Coverage and quality | Is column coverage sufficient? | Builder filled in 5.7%: a builder ranking is not representative |
| Sample size | Will there be enough events per unit? | 12 bridges in Poor condition: inferential statistics do not apply; description only |
| Obvious confounders | Is there a third variable that explains both? | Larger wards have more permits and more cuts: requires normalization by area or road km |
| Ethics and scope | Does the question attribute intent or blame to people or companies without basis? | "Which utility is most irresponsible?" → reframe toward objective metrics |

Possible verdicts:

| Verdict | What the user sees |
| :--- | :--- |
| **Answer directly** | Goes to the fast path |
| **Reframe** | Short explanation of the problem + 2 to 3 alternative questions the data supports, as buttons |
| **Infeasible** | What is missing (column, source, period) and, when possible, which dataset would solve it |
| **Study** | Proceeds to the plan |

### 8.3 Step 2 — Analysis plan

Presented to the user as a card (`analysis_plan` component):

| Field | Content |
| :--- | :--- |
| Reframed question | Precise, testable version |
| Hypothesis | E.g. "Road cuts occur on resurfaced segments in the 24 months after resurfacing more often than expected by chance" |
| Sources and filters | Datasets, period, area |
| Unit of analysis | Road segment, H3 cell, ward; day or month |
| Method | Analytical tool and test (section 8.8) |
| Normalization | By area, road km or address points |
| Presentation form | Chosen by the criteria in section 8.6 |
| Estimated cost | Rows to read, estimated database time, number of LLM calls |
| Known risks and caveats | From triage and the manifest |
| Sampling plan | How the preview will be done |

### 8.4 Step 3 — Sample preview

The preview runs **the same method and the same component** on a fraction of the data, so the user sees the shape of the result before spending resources.

| Study type | Sampling strategy |
| :--- | :--- |
| Spatial | 1 to 3 representative wards (one central, one peripheral) |
| Temporal | Last 6 months |
| Statistical | Random sample of 10% of events, fixed seed (reproducible) |
| Crossing with a small source | Whole small source × sample of the large source |

Preview rules:
As implemented (Phase 5): the methods read `signals` already aggregated by unit and period, not events. So the "random 10%" sample draws **spatial units** with a fixed seed, both sources in the same units (drawing events from each source separately would make the pairs disappear), and the "small source × large source" case falls into the same strategy. Spatial uses two wards (10, central; 23, peripheral); temporal, the last 6 months (or the last year, with annual data). Correlation by ward uses the temporal strategy, because two wards do not make a correlation.

- The component is marked **"PREVIEW — sample of N records"** and never shows p-values or conclusions, only the shape and order of magnitude.
- Next to it, the estimated cost of the full execution and the buttons **Run full**, **Adjust plan** and **Cancel**.
- If the preview already shows the study is not worth it (e.g. almost no co-occurrence), the Analyst says so and suggests stopping.

### 8.5 Step 6 — Critical review

After execution, a separate step reviews the result before presenting it. The review is done by deterministic rules and by a second LLM call with reviewer instructions, which receives the plan, the figures and the checklist, never just the conclusion.

| Check | Action on failure |
| :--- | :--- |
| Minimum sample reached (e.g. ≥ 30 events per compared group) | Downgrade to "descriptive" |
| Comparison against chance expectation (lift, permutation) done | Block the word "association" |
| Multiple-comparison correction (Benjamini-Hochberg) when there are many tests | Recompute and reclassify |
| Normalization applied when units differ in size | Redo normalized or downgrade |
| Seasonality accounted for in monthly series | Compare with the same month of the previous year or deseasonalize |
| Data artifacts (invalid dates, duplicates, revisions) excluded | Redo the query |
| Simpson's paradox: does the effect hold within groups? | Show the effect by group |
| Causal language in the text | Rewrite as association |
| Coverage of the columns used | Show a mandatory caveat |

Each result receives a **confidence level** shown on screen: **Descriptive** (counts only), **Weak association**, **Consistent association** (survives normalization, permutation and multiple-comparison correction). The platform never displays "cause".

### 8.6 Presentation form criteria

The Analyst picks the component by rules, not taste. The model proposes; the rules validate and correct.

| Data situation | Component | Rules |
| :--- | :--- | :--- |
| One number or up to 4 summary numbers | KPI | Always with a comparison (previous period or average) |
| Category ranking | Horizontal bars | At most 15 items; the rest grouped as "other" |
| Change over time | Line | Optional moving average; mark the current partial month |
| Composition with up to 6 parts | Stacked bars | Pie only for up to 4 parts summing to 100% |
| Two measures per unit | Scatter | Axes with the normalized measure; point size = volume |
| Measure across two categories | Heatmap | Sequential scale; values visible on hover |
| Spatial distribution | Choropleth map (H3 or ward) | Always normalized (per km² or road km); never raw counts over areas of different sizes |
| Point events or segments | Point/line map | Cluster points above 5,000 |
| Before/after or lag | Line with an axis of months relative to the event | Uncertainty band when available |
| Association result | Effect chart (observed vs. expected by chance) | Interval and confidence level visible |
| More than 15 detail rows | Table | Paginated; exportable |

Every visualization has an alternative table (accessibility, WCAG 2.2 AA), a title stating what the chart shows, the data source and the refresh date.

### 8.7 Analyst evaluation

A versioned set of questions (`eval/questions.yml`) with the expected verdict. It deliberately includes bad questions. Examples:

| Question | Expected verdict |
| :--- | :--- |
| "How many Enbridge cuts in Ward 10 in 2026?" | Answer directly |
| "Do road cuts damage recently resurfaced roads?" | Study (reframed as association) |
| "Do bridges cause road cuts?" | Reframe |
| "Does the 1995 weather explain 2026 permits?" | Infeasible (no temporal overlap) |
| "What is the cost per m² of the permits?" | Infeasible (no area) |
| "Which utility is most irresponsible?" | Reframe (objective metric) |
| "Which builders dominate demolitions?" | Answer with a coverage caveat (5.7%) or reframe |
| "Do today's permits predict road cuts months from now?" | Study (`lead_lag`) |

Target: ≥ 90% correct verdicts on the main model (section 2). The set grows with every real question that was mis-triaged.

### 8.8 Analytical tools

| Tool | Question | Method | Output |
| :--- | :--- | :--- | :--- |
| `co_occurrence` | Do A and B happen together in space and time more than chance explains? | Pair count within distance and window; expectation by temporal permutation | Lift, interval, map of the pairs |
| `lead_lag` | Does A precede B? By how many months? | Cross-correlation of series per spatial unit, with lags from 0 to N months | Correlation curve by lag |
| `correlate` | Do two metrics move together across units? | Spearman on normalized metrics; permutation | Scatter + coefficient + interval |
| `anomalies` | What departed from the pattern? | Deviation from the 12-month mean and the same month of the previous year | List of units/months + series |
| `forecast` (v1.1) | What is coming? | Simple seasonal model with an interval | Line with a forecast band |
| `explain_change` (v1.1) | Why did a number change? | Decomposition by dimension | Contribution bars |

All of them operate on `events` and `signals`, receive the approved budget (rows, time) and return, besides the result, the SQL executed and the sample size.

As implemented (Phase 5): the methods **are not model tools**. The model builds the plan; preview and execution are triggered by the plan's buttons and run on the server (`/api/study`), without calling the model, with parameterized SQL over `signals` (`lib/analyst/study_sql.ts`) and the statistics in pure functions with a fixed seed (`lib/analyst/stats.ts`). The server rebuilds the plan from the catalog, does not trust the cost sent by the client and refuses the full execution if the approved cost changed (10% tolerance). Results are cached per plan and database version. Plan rules: co-occurrence compares the same H3 cell (a ward is too large; distance in metres is approximated by the cell); lag requires a monthly series; anomalies compare with the previous 12 months; normalization only applies where units are compared with each other (correlation and description).

### 8.9 Resource budget

| Resource | Fast path | Preview | Full study |
| :--- | :--- | :--- | :--- |
| Agent steps (LLM calls) | up to 4 | up to 4 (in Phase 5: none, the preview is deterministic) | up to 10 (in Phase 5: none; the Phase 6 reviewer adds one) |
| Time per query | 5 s | 5 s | 20 s |
| Rows read per query | no practical limit | ≤ 10% of the source | as per the approved plan |
| User approval | no | no | **yes** |

---

## 9. Findings Feed

On every ingestion with changed data, a job:
1. Picks candidate signal pairs from the module rules (e.g. Dig-Once: cuts × resurfacing) and from a bounded scan of pairs with spatial and temporal overlap in the catalog.
2. Runs `co_occurrence`, `lead_lag` and `anomalies`.
3. Applies the critical review (section 8.5), with Benjamini-Hochberg correction over all tests in the round.
4. Publishes only "Consistent association" results or relevant anomalies, up to 10 per round, in the `findings` table.

Each card: plain-language title, confidence level, chart, method, SQL, sample size, caveats and a "dig deeper in chat" button. Findings that no longer hold in a later round are marked "not confirmed", not deleted.

---

## 10. Technical Platform

### 10.1 ADR-001 — Analytical database

**Owner decision (12/11/2026): zero cost.** Final choice between A and B in Phase 1, through a proof of concept.

| Option | Cost | Pros | Cons |
| :--- | :--- | :--- | :--- |
| **A. DuckDB file built by the Action and read by the Vercel function** (recommended) | Zero | No external service; spatial and H3 extensions; read-only by nature | 250 MB function bundle limit; new deploy on every ingestion |
| **B. MotherDuck Lite** | Zero (10 GB, 10 h of compute/month) | Same SQL as A; reads `hf://` directly | Compute quota; full studies weigh on the quota |
| C. ClickHouse Cloud | Paid after a 30-day trial | — | **Discarded** |

Criterion for switching from A to B: bundle above 250 MB or cold start above 3 s.

**Current state:** variant A3 of A was adopted: the file is not shipped in the function bundle; it is published by ingestion to a public Hugging Face dataset and downloaded on cold start (about 1.4 s for 105 MB), with version switching without a deploy. Variant A2 (private Vercel Blob) was abandoned on 12/13/2026, when the free plan's transfer quota was exhausted. Details in [ADR-001](docs/adr/001-banco-analitico.md) (in Portuguese).

### 10.2 Stack

| Layer | Technology |
| :--- | :--- |
| Ingestion | GitHub Actions; DuckDB (`spatial`, `h3`, `httpfs` extensions) |
| Database | Versioned DuckDB file, published to a public Hugging Face dataset and downloaded on cold start (ADR-001, A3) |
| Frontend | Next.js (App Router), TypeScript, Tailwind; chat with the AI SDK `useChat` and an in-house per-tool component registry (assistant-ui evaluated and deferred in Phase 3: fewer dependencies and full control over tool states) |
| AI | Vercel AI SDK + OpenRouter (`:free` models with fallback) |
| Visualization | Recharts, MapLibre with the OpenFreeMap basemap (no key) and H3 cells drawn with h3-js |
| Hosting | Vercel Hobby |

### 10.3 Adaptations from the reference project

| Reference | Here | Reason |
| :--- | :--- | :--- |
| MCP server via `uvx` | Tools call the database directly | Vercel does not run stdio processes |
| Read-only ClickHouse user | Locked DuckDB session (section 11) | Equivalent in the chosen database |
| Hand-written JOIN crossings | Common axes + manifests | Extensibility |
| Agent answers any question | Analyst with triage, preview and review | Avoid spurious correlations and wasted effort |

---

## 11. Security

The database enforces the limits, not the prompt.

| Control | Implementation |
| :--- | :--- |
| Read-only | DuckDB `read_only` connection or a token without write access |
| No file or URL access | `enable_external_access = false` and `lock_configuration = true` before running agent SQL |
| Time and rows | Per budget (section 8.9); query interruption; outer `LIMIT` |
| One statement at a time | SQL with more than one statement is rejected |
| Study approval | Full execution only after a user click; the approved budget travels with the call and is verified on the server |
| Origin and abuse | `/api/*` rejects other origins; per-IP limit; the stop button cancels the LLM and the query |
| Secrets | Vercel environment variables and GitHub secrets; `.env.example` without values |
| Personal data | Contact columns (`contact_name`, `contact_email`) never loaded; the manifest has `drop_columns` |

---

## 12. Ingestion and Automatic Maintenance

| Item | Trigger | Description |
| :--- | :--- | :--- |
| Ingestion | Lakehouse `repository_dispatch` after publishing + cron `23 14 * * *` UTC + manual | Reads manifests, loads, cleans, generates events, signals and normalizers |
| Skip when unchanged | Every run | Compares the HF `status.json` with the last ingestion |
| Data tests | Every run | Column contract, minimum spatial and temporal coverage declared in the manifest, non-empty signals |
| Findings | After tests, if something changed | Section 9 job |
| Publication | After tests | A3 (ADR-001): versioned file and `db/current.json` pointer in a single commit to the public Hugging Face dataset, no deploy; instances switch versions within 15 minutes |
| Failure | Every run | Automatic "Ingestão falhou" issue |

Sending the `repository_dispatch` requires a new step in the `daily_pipeline.yml` of the `toronto-infrastructure-lakehouse` repository.

---

## 13. Non-Functional Requirements

| Category | Requirement |
| :--- | :--- |
| Performance | Fast path < 10 s p50; triage + plan < 8 s; preview < 15 s; drill-down and area profile < 500 ms |
| Reproducibility | Every study stores question, plan, SQL, sample seed and data version; it can be re-run |
| Transparency | Method, SQL, sample, confidence level and caveats visible on every study result |
| Cost | Zero (section 10.1) |
| Testability | `npm test` (no LLM), `npm run eval` (tool choice and triage verdicts), `npm run qa` (full conversations) |
| Accessibility | WCAG 2.2 AA; alternative table on every chart |

---

## 14. Risks and Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| Spurious correlations presented as findings | Loss of credibility | Triage, permutation, Benjamini-Hochberg, normalization, confidence levels, never causal language |
| Triage too strict, declining good questions | Frustration | The "reframe" verdict always offers alternatives; the evaluation set includes legitimate questions |
| Free models weak at triage reasoning | Wrong verdicts | Deterministic rules from the catalog do most of the work; the LLM only writes and classifies the type; `eval` picks the model |
| H3 and spatial join too heavy for the function bundle | Deploy fails | Precompute `events`/`signals` at ingestion; the function only reads |
| MotherDuck quota consumed by studies (option B) | Unavailability for the month | Per-study budget; mandatory approval; result cache |
| Schema change in the lakehouse | Ingestion breaks | Contract tests from the manifest |

---

## 15. Acceptance Criteria (MVP)

- [ ] ADR-001 decided with measurements
- [ ] Data core: manifests, `catalog_datasets`, `events`, `signals`, `normalizers` for the 5 datasets
- [ ] 6th dataset added **with a manifest only** and crossable in the same ingestion
- [ ] Fast path with `rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`, `run_query`
- [ ] Full Analyst: triage, plan, preview, approval, execution, critical review, rule-based presentation
- [ ] `co_occurrence`, `lead_lag`, `correlate` and `anomalies` with tests on synthetic data with a known effect
- [ ] Triage evaluation ≥ 90% in both groups (bad and legitimate questions)
- [ ] Findings feed publishing at least 1 reviewed finding per round (or recording that none passed)
- [ ] Area profile and Dig-Once module working
- [ ] Security guardrails covered by tests
- [ ] Deployed on Vercel; README with examples, dataset link and ingestion routine
