[Português](README.md) | [English](README.en.md) | **Français**

# Toronto Data Insights

**Croisement de sources multiples sur les données ouvertes de Toronto, avec une IA analyste qui évalue chaque question avant d'y répondre.**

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
![Data Contracts](https://img.shields.io/badge/-Data_Contracts_(manifestes)-555)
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

## Vue d'ensemble

La Ville de Toronto publie des centaines de jeux de données : permis de construire, permis de coupe de chaussée des services publics, resurfaçage des rues, ponts, projets d'immobilisations. Chacun a son propre format et ses propres clés, et les croiser exige d'ordinaire une jointure écrite à la main pour chaque paire de sources.

Le projet résout ce problème en deux couches :

1. **Un noyau de données fondé sur des axes communs.** Chaque jeu de données est relié, une seule fois, à l'espace (cellule H3 rés. 9, quartier électoral ou *ward*, tronçon de rue `centreline_id`) et au temps (mois). Dès lors, n'importe quelle source se croise avec n'importe quelle autre par l'axe commun, sans nouveau code. Ajouter une source, c'est écrire un manifeste YAML validé par JSON Schema.
2. **Une IA analyste soumise à des règles de rigueur.** L'utilisateur pose ses questions en langage naturel (portugais, anglais ou français). Les questions descriptives reçoivent une réponse immédiate sous forme de composants visuels. Celles qui demandent une association passent par un triage, un plan, un aperçu sur échantillon et une approbation explicite avant l'exécution ; le résultat est ensuite soumis à une revue critique déterministe (tests de permutation, correction des comparaisons multiples, normalisation par l'exposition) et reçoit un niveau de confiance. La plateforme n'affirme jamais de causalité.

Le principe qui traverse toute la conception : **ce sont la base de données et le code qui imposent les limites, pas le prompt.** Le SQL généré par l'IA s'exécute dans une session DuckDB en lecture seule, accès externe désactivé et configuration verrouillée ; les chiffres cités dans la réponse sont vérifiés contre les résultats des outils ; le contexte entre les questions est signé par HMAC.

---

## Fonctionnalités

| Domaine | Ce qu'il apporte |
| :--- | :--- |
| **Chat analytique** | Questions en pt/en/fr ; réponses sous forme de composants React (classement, série temporelle, carte de cellules H3, carte de points, indicateurs, tableau), un composant par outil |
| **Module Analyste** | Triage avec quatre verdicts (direct, étude, reformuler, irréalisable), plan d'analyse modifiable, aperçu sur échantillon, approbation, exécution et revue critique |
| **Méthodes analytiques** | Cooccurrence spatio-temporelle, décalage (*lead-lag*), corrélation (Pearson/Spearman) et anomalies, toutes testées contre le hasard par permutation à graine fixe |
| **Niveaux de confiance** | Descriptif, Association faible, Association cohérente, décidés par des règles, jamais par le modèle |
| **Onglet Données** | Grille paginée avec filtre avancé, profil de colonne (taux de remplissage, valeurs distinctes, quartiles, histogramme), export CSV et requête reproductible |
| **Sélections enregistrées** | Filtres nommés et immuables, citables dans le prompt avec `@` ; l'outil `cross_selections` croise jusqu'à 4 sélections sur un axe commun |
| **Carte et carnet** | Couches par source comptées par *ward* dans le périmètre choisi ; carnet qui épingle les résultats avec leur requête et la version des données |
| **Catalogue** | 557 jeux de données du portail avec recherche par pertinence (synonymes pt/en), facettes et lentilles thématiques ; 71 jeux prêts à croiser rejoignent l'étude en un clic |
| **Mise à jour continue** | Ingestion quotidienne et événementielle, idempotente par empreinte, avec tests de données ; le serveur change de version de base sans redéploiement |

---

## L'architecture en une page

```
Portail de données ouvertes de Toronto (CKAN)
        │
        ▼
Lakehouse sur Hugging Face (Parquet : silver, gold et couche Study avec axes communs)
        │  repository_dispatch à la publication + cron quotidien
        ▼
GitHub Actions : ingestion (Python, uv, DuckDB spatial/h3)
  manifestes YAML ─► ELT en SQL ─► nettoyage ─► événements ─► signaux (H3, ward, tronçon, mois)
  tests de données ─► tests des limites de la base ─► publication versionnée (pointeur + fichier)
        │
        ▼
Jeu de données public sur Hugging Face : db/current.json + db/toronto-<date>-<empreinte>.duckdb
        │  téléchargement au démarrage à froid, relecture du pointeur toutes les 15 min
        ▼
Vercel (Next.js 16, fonctions Node)
  /api/chat ── agent (AI SDK) ── outils typés (Zod) ── DuckDB en lecture seule
  /api/tabela, /api/drilldown, /api/query ── requêtes prédéfinies, sans LLM
        │
        ▼
Interface en trois colonnes : configuration de l'étude | chat | panneau (Carte, Données, Artefacts, Carnet)
```

Chaque couche, flux et décision est détaillé dans **[README_HOW_IT_WORKS.fr.md](README_HOW_IT_WORKS.fr.md)**.

---

## Pile technique

| Couche | Technologies |
| :--- | :--- |
| Source | Portail de données ouvertes de Toronto (CKAN), lakehouse Parquet sur Hugging Face |
| Ingestion | Python 3.12, uv, DuckDB (extensions `spatial`, `h3`, `httpfs`), JSON Schema, pytest |
| Orchestration | GitHub Actions (cron, `repository_dispatch`, `workflow_dispatch`), ticket automatique en cas d'échec |
| Base analytique | DuckDB embarqué, fichier versionné publié dans un jeu de données Hugging Face (ADR-001) |
| Backend | Next.js 16 (App Router, gestionnaires de routes), TypeScript, `@duckdb/node-api`, Zod |
| IA | Vercel AI SDK 7, OpenRouter (chaîne de modèles avec repli), fournisseur compatible OpenAI |
| Frontend | React 19, Tailwind CSS 4 (container queries, thèmes clair et sombre), Recharts, MapLibre GL, h3-js |
| Qualité | node:test, pytest, ESLint, `tsc --noEmit`, évaluations du triage, de l'exactitude (pass^k) et des études |
| Hébergement | Vercel (Hobby), coût d'infrastructure nul |

---

## Données

Source : jeu de données public [`belarminodrive/toronto-infrastructure-lakehouse`](https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse).

| Source organisée | Lignes (déc. 2026) | Usage principal |
| :--- | ---: | :--- |
| `building_permits_active` | 185 222 | Permis de construire, type de travaux, coût déclaré |
| `utility_cut_permits` | 88 927 | Coupes de chaussée par service public |
| `bridge_structures` | 1 829 | Ponts et état structurel |
| `road_resurfacing` | 1 588 | Resurfaçage prévu, avec géométrie |
| `capital_projects` | 46 | Grands projets |
| `address_points`, `intersection_file`, `toronto_centreline` | référence | Géoréférencement, *wards* et tronçons de rue |

Au-delà des sources organisées, la couche Study du lakehouse apporte des dizaines de jeux de données déjà enrichis des axes communs, chargés à la demande (ADR-002). Dictionnaire complet (en portugais) : [docs/dicionario-de-dados.md](docs/dicionario-de-dados.md).

---

## Exemples de questions

Requête directe :
- *« Quels services publics ont le plus de coupes de chaussée dans le Ward 10 ? »*
- *« Comment ont évolué les permis de construire délivrés par mois en 2026 ? »*

Étude (triage, plan, aperçu et approbation) :
- *« Les coupes de chaussée surviennent-elles sur des rues récemment resurfacées plus que le hasard ne l'explique ? »*
- *« Les permis de construire précèdent-ils les coupes de chaussée ? Avec combien de mois de décalage ? »*
- *« Quels wards se sont écartés de leur profil habituel de coupes ce mois-ci ? »*

Reformulées ou refusées, avec explication :
- *« Les ponts causent-ils des coupes de chaussée ? »* (question causale sans mécanisme)
- *« Quel est le coût au m² des permis ? »* (les données ne contiennent pas de superficie)

---

## Exécution locale

Prérequis : Node.js 24, Python 3.12 avec [uv](https://docs.astral.sh/uv).

```bash
npm ci
cp .env.example .env.local     # renseigner OPENROUTER_APIKEY et OPENROUTER_LLM_MODEL_001..004
uv sync
npm run ingest:build           # génère data/toronto.duckdb à partir du lakehouse
npm run dev                    # http://localhost:3000
```

| Commande | Rôle |
| :--- | :--- |
| `npm run test:unit` | Règles de l'Analyste, statistique, routage, i18n, sélections, version de la base |
| `npm run test:db` | Limites de la base et outils de l'agent contre la vraie base DuckDB |
| `npm run ingest:test` | Tests de l'ingestion (manifestes, noyau, tests de données, réponses de référence) |
| `npm run eval` | Verdicts du triage sur 34 questions, y compris de mauvaises questions, en pt/en/fr |
| `npm run eval:golden -- URL --runs 3` | Exactitude numérique contre des réponses calculées dans la base, avec pass^k |
| `node scripts/eval-study.mjs URL` | Études de bout en bout : triage, plan, aperçu et exécution |

---

## Documentation

| Document | Contenu |
| :--- | :--- |
| [README_HOW_IT_WORKS.fr.md](README_HOW_IT_WORKS.fr.md) | Fonctionnement détaillé : couches, flux, sous-flux, sécurité, statistique, tests |
| [PRD](PRD_Toronto-Generative-UI.fr.md) | Exigences, noyau de données, module Analyste, sécurité, critères d'acceptation |
| [Feuille de route](Roadmap_Toronto-Generative-UI.fr.md) | Phases, livrables et prochaines étapes |
| [ADR-001](docs/adr/001-banco-analitico.md) (pt) | Base analytique : mesures, alternatives et passage du Blob à un jeu de données public |
| [ADR-002](docs/adr/002-fontes-study-sob-demanda.md) (pt) | Sources de la couche Study chargées à la demande |
| [Dictionnaire de données](docs/dicionario-de-dados.md) (pt) | Colonnes, types, descriptions et concepts, générés à partir des manifestes |

---

## Licence

[MIT](LICENSE). Données : Open Government Licence – Toronto.
