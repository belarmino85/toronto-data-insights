[Português](README.md) | [English](README.en.md) | **Français**

# Toronto Data Insights

**Une IA analyste sur 26 millions d'enregistrements des données ouvertes de Toronto : elle croise n'importe quelle source avec n'importe quelle autre dans l'espace et le temps, et évalue la question avant d'y répondre.**

[Ouvrir l'application](https://toronto-data-insights.vercel.app) · [Fonctionnement](README_HOW_IT_WORKS.fr.md) · [Décisions d'architecture](docs/adr/)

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

## Le problème

Le [portail de données ouvertes de Toronto](https://open.toronto.ca/catalogue/) publie plus de 550 jeux de données : collisions routières, incidents policiers, retards du transport en commun, inspections sanitaires, permis de construire, zonage, réseaux d'eau et d'égout, arbres de rue. Chacun a son format, ses clés et sa granularité. Répondre à une question aussi simple que *« où les collisions graves se concentrent-elles par rapport aux zones scolaires ? »* exige de télécharger, nettoyer, géoréférencer et écrire une jointure pour chaque paire de sources.

## La solution

1. **Un noyau de données sur des axes communs.** Chaque jeu de données est rattaché une seule fois à l'espace (cellule H3 rés. 9, quartier électoral, tronçon de voie `centreline_id`) et au temps (mois). Dès lors, toute source se croise avec toute autre sans nouveau code. Une nouvelle source entre par un manifeste YAML validé par JSON Schema.
2. **Une IA analyste soumise à des règles de rigueur.** La question arrive en portugais, en anglais ou en français. Les requêtes descriptives reçoivent une réponse immédiate, avec cartes, séries et classements. Les questions d'association passent par un tri, un plan modifiable, un aperçu sur échantillon et l'approbation de l'utilisateur ; le résultat subit ensuite une revue critique déterministe (tests de permutation, correction de Benjamini-Hochberg, normalisation par l'exposition) et reçoit un niveau de confiance. La plateforme n'affirme jamais de causalité.

Le principe de toute la conception : **ce sont la base et le code qui imposent les limites, pas le prompt.**

---

## Les données

Source primaire : le [catalogue de données ouvertes de la Ville de Toronto](https://open.toronto.ca/catalogue/) (Open Government Licence – Toronto), répliqué en Parquet dans le lakehouse [`belarminodrive/toronto-infrastructure-lakehouse`](https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse).

**557** jeux de données du portail catalogués et consultables dans l'application ; **71** d'entre eux, en **125 tables** et **26,5 millions de lignes**, déjà rattachés aux axes communs et prêts à croiser.

| Thème | Points forts | Volume |
| :--- | :--- | ---: |
| **Mobilité et sécurité routière** | Collisions avec tués ou blessés graves (KSI), collisions signalées par la police, comptages de circulation sur tronçons et carrefours depuis 1984, vitesses des afficheurs Watch Your Speed, apaisement de la circulation, réseau cyclable | 18 millions |
| **Transport en commun** | Retards des autobus, tramways et métro de la TTC, avec cause et durée | 189 mille |
| **Sécurité publique** | Indicateurs de crimes graves, coups de feu, vols dans les véhicules et vols de vélos | 609 mille |
| **Urgences** | Interventions et incendies des pompiers depuis 2011 | 2 millions |
| **Logement et aménagement urbain** | Permis de construire actifs et clos, demandes d'aménagement, Committee of Adjustment, examens et règlement de zonage (By-law 569-2013), locations de courte durée, évaluations d'immeubles d'appartements | 1,5 million |
| **Contrôle et santé** | Inspections sanitaires DineSafe, enquêtes de la réglementation municipale, infractions de construction, qualité de l'eau des plages | 630 mille |
| **Infrastructures urbaines** | Coupes de chaussée des services publics, resurfaçage et reconstruction de voies, trottoirs, ponts, réseaux d'eau, d'égout et de drainage | 900 mille |
| **Environnement et équipements** | Arbres de rue, potentiel solaire des toits (SolarTO), espaces verts, parcs, écoles, garderies, mobilier urbain, profils des quartiers (recensements 2001 à 2016) | 1,4 million |

Les axes de référence (points d'adresse, intersections et axes de voie) géoréférencent l'ensemble. Dictionnaire complet des colonnes et concepts : [docs/dicionario-de-dados.md](docs/dicionario-de-dados.md).

---

## Exemples de questions

**Requête directe**, réponse en quelques secondes :
- *« Quels quartiers comptent le plus de collisions graves impliquant des piétons en 2025 ? »*
- *« Comment les retards du métro de la TTC ont-ils évolué par mois, et quelles sont les causes les plus fréquentes ? »*
- *« Où se trouvent les établissements avec le plus d'infractions DineSafe ? »*

**Étude**, avec tri, plan, aperçu et approbation :
- *« Les vols de vélos suivent-ils l'offre de stationnement pour vélos par quartier ? »*
- *« Y a-t-il plus de collisions graves près des zones scolaires équipées d'afficheurs de vitesse que le hasard ne l'explique ? »*
- *« Les permis de construire précèdent-ils les coupes de chaussée sur le même tronçon ? Avec combien de mois de décalage ? »*

**Reformulée ou refusée**, avec l'explication :
- *« Les radars font-ils baisser les accidents ? »* (question causale ; la plateforme propose la version associative)
- *« Quel est le coût au m² des permis ? »* (les données n'ont pas de surface)

---

## Points forts techniques

| Domaine | Ce qui a été construit |
| :--- | :--- |
| **Garde-fous dans la base** | Le SQL de l'IA s'exécute dans une session DuckDB en lecture seule, accès externe désactivé, configuration verrouillée, temps et lignes limités. Les nombres cités sont vérifiés contre les sorties des outils ; le contexte entre questions est signé par HMAC |
| **Statistique défendable** | Cooccurrence spatio-temporelle, décalage (lead-lag), corrélation et anomalies, tous testés contre le hasard par permutation à graine fixe. La correction des comparaisons multiples s'accumule sur la session : tester des hypothèses jusqu'à ce qu'une « marche » ne fonctionne pas |
| **Generative UI** | Chaque outil de l'agent a un composant React : carte de cellules H3, carte de points, série temporelle, classement, KPI, tableau. Grille de données avec filtre avancé, profil de colonne et requête reproductible |
| **Ingénierie des données** | Ingestion en Python, uv et DuckDB (`spatial`, `h3`) orchestrée par GitHub Actions, quotidienne et événementielle, idempotente par empreinte, avec tests de données. La base est publiée versionnée et le serveur change de version sans redéploiement |
| **Résilience des LLM** | Chaîne de modèles via OpenRouter avec repli automatique entre groupes (modèle retiré du catalogue, quota, crédit), filtrage par fenêtre de contexte et budget quotidien pour les modèles payants |
| **Qualité** | Tests unitaires et tests des limites de la base (node:test, pytest), évaluation du tri sur 34 questions, y compris de mauvaises questions, en trois langues, et exactitude numérique contre des réponses de référence (pass^k) |
| **Coût zéro** | Vercel Hobby, jeu de données public sur Hugging Face et modèles gratuits par défaut (ADR-001) |

---

## Architecture

```
open.toronto.ca (CKAN) ──► Lakehouse sur Hugging Face (Parquet : silver, gold, couche Study)
                                   │  repository_dispatch à la publication + cron quotidien
                                   ▼
             GitHub Actions : manifestes YAML ─► ELT en SQL ─► axes H3 / quartier / tronçon / mois
                              tests de données ─► publication versionnée du fichier DuckDB
                                   │
                                   ▼
             Vercel (Next.js 16) : /api/chat ── agent (AI SDK) ── outils typés (Zod)
                                   │                         └──► DuckDB en lecture seule
                                   ▼
             Interface : étude | chat | panneau (Carte, Données, Artefacts, Carnet)
```

Chaque couche, flux et décision est détaillé dans [README_HOW_IT_WORKS.fr.md](README_HOW_IT_WORKS.fr.md).

| Couche | Technologies |
| :--- | :--- |
| Ingestion | Python 3.12, uv, DuckDB (`spatial`, `h3`, `httpfs`), JSON Schema, pytest, GitHub Actions |
| Backend | Next.js 16 (App Router), TypeScript strict, `@duckdb/node-api`, Zod |
| IA | Vercel AI SDK 7, OpenRouter, fournisseur compatible OpenAI (NVIDIA) en repli |
| Frontend | React 19, Tailwind CSS 4, Recharts, MapLibre GL, h3-js ; interface en pt, en et fr |

---

## Exécution locale

Prérequis : Node.js 24 et Python 3.12 avec [uv](https://docs.astral.sh/uv).

```bash
npm ci
cp .env.example .env.local     # OPENROUTER_APIKEY et OPENROUTER_LLM_MODEL_001..004
uv sync
npm run ingest:build           # génère data/toronto.duckdb à partir du lakehouse
npm run dev                    # http://localhost:3000
```

| Commande | Rôle |
| :--- | :--- |
| `npm run test:unit` | Règles de l'Analyste, statistique, routage, repli des modèles, i18n |
| `npm run test:db` | Limites de la base et outils de l'agent contre le vrai DuckDB |
| `npm run ingest:test` | Tests de l'ingestion : manifestes, noyau, tests de données |
| `npm run eval` | Verdicts du tri sur 34 questions, en pt, en et fr |
| `npm run eval:golden -- URL --runs 3` | Exactitude numérique contre des réponses calculées dans la base |

---

## Documentation

| Document | Contenu |
| :--- | :--- |
| [Fonctionnement](README_HOW_IT_WORKS.fr.md) | Couches, flux, sécurité, statistique et tests en détail |
| [PRD](PRD_Toronto-Generative-UI.fr.md) et [Feuille de route](Roadmap_Toronto-Generative-UI.fr.md) | Exigences, critères d'acceptation, phases et prochaines étapes |
| [ADR-001](docs/adr/001-banco-analitico.md) et [ADR-002](docs/adr/002-fontes-study-sob-demanda.md) | Base analytique et sources chargées à la demande |
| [Dictionnaire de données](docs/dicionario-de-dados.md) | Colonnes, types et concepts, générés à partir des manifestes |

---

## Licence

Code : [MIT](LICENSE). Données : [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/), via [open.toronto.ca/catalogue](https://open.toronto.ca/catalogue/).
