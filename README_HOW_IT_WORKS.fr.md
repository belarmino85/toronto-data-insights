[Português](README_HOW_IT_WORKS.md) | [English](README_HOW_IT_WORKS.en.md) | **Français**

# Fonctionnement

Ce document décrit Toronto Data Insights de bout en bout : origine des données, ingestion, modèle de données, base analytique, agent d'IA, module Analyste, statistique, interface, sécurité, exploitation et stratégie de tests. Chaque section indique les fichiers où se trouve la logique.

Sommaire

1. [Principes de conception](#1-principes-de-conception)
2. [Vue des composants](#2-vue-des-composants)
3. [Pipeline de données](#3-pipeline-de-données)
4. [Modèle de données : axes communs](#4-modèle-de-données--axes-communs)
5. [Base analytique en production](#5-base-analytique-en-production)
6. [Agent d'IA](#6-agent-dia)
7. [Module Analyste](#7-module-analyste)
8. [Méthodes statistiques et revue critique](#8-méthodes-statistiques-et-revue-critique)
9. [Interface](#9-interface)
10. [Sélections enregistrées et croisement par axe](#10-sélections-enregistrées-et-croisement-par-axe)
11. [Sécurité et garde-fous](#11-sécurité-et-garde-fous)
12. [Internationalisation](#12-internationalisation)
13. [Observabilité et coût](#13-observabilité-et-coût)
14. [Qualité : tests et évaluations](#14-qualité--tests-et-évaluations)
15. [CI/CD et exploitation](#15-cicd-et-exploitation)
16. [Carte du dépôt](#16-carte-du-dépôt)
17. [Décisions et compromis](#17-décisions-et-compromis)

---

## 1. Principes de conception

| Principe | Où il apparaît dans le code |
| :--- | :--- |
| **La base impose les limites, pas le prompt** | Session DuckDB en lecture seule, `enable_external_access = false`, `lock_configuration = true`, temps et lignes bornés (`lib/db/connection.ts`) |
| **Axes communs plutôt que jointures par paires** | Chaque jeu de données est relié une fois à H3 rés. 9, *ward*, `centreline_id` et mois ; les croisements n'utilisent que ces axes (`ingestion/core.py`) |
| **Nouvelle source = manifeste** | `catalog/datasets/<nom>.yml`, validé par `catalog/schema.json` ; aucun nouveau code de croisement |
| **Aucune étude sans triage ni aperçu** | Routage décidé côté serveur à partir des résultats des outils, pas du texte du modèle (`lib/analyst/routing.ts`) |
| **Des règles déterministes partout où il y a décision** | Verdict du triage, niveau de confiance, composant de présentation et suggestions sont des fonctions pures et testées ; le modèle propose, le code décide |
| **Jamais de langage causal** | Trois niveaux permis (Descriptif, Association faible, Association cohérente) ; les termes causaux du texte final sont détectés et journalisés |
| **Un composant par outil** | `lib/tools/<nom>.ts` a son pendant `components/tools/<nom>.tsx`, enregistré dans `components/tools/registry.tsx` |
| **Coût d'infrastructure nul** | Hugging Face, GitHub Actions, Vercel Hobby et modèles gratuits d'OpenRouter, avec budget et repli |
| **Reproductibilité** | Graine fixe dans les tests de permutation, version des données apposée sur chaque résultat, requête SQL exportable |

---

## 2. Vue des composants

```
                    ┌──────────────────────────────────────────────┐
                    │ Portail de données ouvertes de Toronto (CKAN)│
                    └──────────────────────┬───────────────────────┘
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │ Lakehouse sur Hugging Face (Parquet)         │
                    │ silver · gold · study/<nom>.parquet          │
                    │ status.json · study/manifest.json            │
                    └───────┬──────────────────────────┬───────────┘
          repository_dispatch│ + cron                  │ HTTPS, à la demande
                            ▼                          │
  ┌────────────────────────────────────────────┐       │
  │ GitHub Actions : ingestion                 │       │
  │ fingerprint ─► validate ─► build_db        │       │
  │ ─► checks ─► test:db ─► hf_db.py publish   │       │
  └───────────────────────┬────────────────────┘       │
                          ▼                            │
  ┌────────────────────────────────────────────┐       │
  │ Jeu de données public sur Hugging Face     │       │
  │ db/current.json (pointeur)                 │       │
  │ db/toronto-<date>-<empreinte>.duckdb       │       │
  └───────────────────────┬────────────────────┘       │
                          ▼ démarrage + relecture      ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │ Vercel : Next.js 16 (fonctions Node)                             │
  │                                                                  │
  │  /api/chat ─► périmètre ─► contexte signé ─► agent (AI SDK)      │
  │                 └─► outils (Zod) ─► DuckDB en lecture seule      │
  │  /api/tabela · /api/drilldown · /api/query · /api/estudo         │
  │  /api/fontes · /api/wards · /api/pedidos · /api/health           │
  └───────────────────────┬──────────────────────────────────────────┘
                          ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │ Navigateur : React 19                                            │
  │ barre d'étude │ chat (Generative UI) │ Carte · Données ·         │
  │ (sources, périmètre, mode)           │ Artefacts · Carnet        │
  └──────────────────────────────────────────────────────────────────┘
```

---

## 3. Pipeline de données

### 3.1 Origine

Le dépôt jumeau `toronto-infrastructure-lakehouse` extrait le portail CKAN et publie sur Hugging Face un lakehouse en architecture médaillon : une couche **silver** (tables nettoyées par source), **gold** (*marts* thématiques) et **study** (jeux du portail déjà enrichis de lat/lon, H3, *ward* et période, décrits dans `study/manifest.json`). À chaque publication, il déclenche un `repository_dispatch` de type `lakehouse-published`.

### 3.2 Contrat de données : le manifeste

Chaque source organisée est décrite par un fichier YAML dans `catalog/datasets/`, validé par `catalog/schema.json` :

- **Identité et grain :** `name`, `id`, description du grain, textes en pt, en et fr (`i18n`).
- **Espace :** stratégie `point`, `line`, `geo_id_lookup` (résolution par adresse ou intersection) ou `none`.
- **Temps :** colonnes de début et de fin, plage valide (`valid_range`, p. ex. `today+5y`) et granularité.
- **Dimensions et métriques :** colonnes agrégeables, tables de normalisation des valeurs (`catalog/maps/`) et expressions de métrique (`count(*)`, `sum(...)`).
- **Confidentialité :** `drop_columns` liste les colonnes jamais chargées.
- **Couverture :** notes sur la géolocalisation, les dates invalides de la source et la fréquence de mise à jour.

`ingestion/validate.py --remote` vérifie, au-delà du schéma, que chaque colonne citée existe bel et bien dans le Parquet d'origine.

### 3.3 Workflow d'ingestion (`.github/workflows/ingest.yml`)

```
déclencheur (dispatch | cron 14:23 UTC | manuel avec force)
  │
  ├─ fingerprint.py : empreinte du status.json du lakehouse + code de l'ingestion
  ├─ hf_db.py check : comparaison avec l'empreinte du pointeur publié
  │    └─ identique ─► arrêt (idempotent, sans coût)
  ├─ pytest + validate --remote
  ├─ build_db.py --require-geo
  │    ├─ ELT : lit le Parquet via httpfs, applique db/clean/*.sql
  │    ├─ core.py : events, event_cells, signals, normalizers, catalogue
  │    └─ checks.py : tests de données (un échec bloque la publication)
  ├─ npm run test:db : garde-fous et outils contre la base tout juste générée
  ├─ hf_db.py publish : un seul commit avec le fichier versionné, le pointeur et
  │    la suppression des versions au-delà des trois plus récentes
  └─ échec à n'importe quelle étape ─► ouvre ou commente le ticket « Ingestao falhou »
```

### 3.4 Construction du noyau (`ingestion/core.py`)

- **Points :** coordonnées lues dans le GeoJSON avec les fonctions JSON de DuckDB ; celles qui tombent hors de l'emprise de Toronto sont écartées.
- **Lignes :** échantillonnées tous les 25 m (bien en deçà de l'arête d'environ 174 m d'une cellule H3 rés. 9) ; chaque échantillon porte sa part de la longueur, ce qui donne les mètres de rue par cellule dans `event_cells`.
- **Longueurs :** approximation équirectangulaire locale, à l'erreur négligeable à l'échelle d'une ville.
- **Recherche par adresse et intersection :** les sources sans coordonnées (p. ex. les coupes de chaussée) héritent de la position de `address_points` ou `intersection_file`, et le champ `located_by` consigne le chemin suivi.
- **Ward et tronçon de rue :** attribués spatialement ; `centreline_id` relie les événements aux tronçons de `toronto_centreline`.
- **Signaux :** agrégés par unité (cellule, *ward*, ville) et période ; dimensions seulement aux niveaux *ward* et ville, pour maîtriser la taille.
- **Normalisateurs :** superficie en km², km de rue (classes routières seulement) et points d'adresse par cellule et par *ward*, pour des taux rapportés à l'exposition.

### 3.5 Tests de données (`ingestion/checks.py`)

Ils s'exécutent à la fin de chaque génération et bloquent la publication :

- **Contrat du noyau :** colonnes obligatoires de chaque table.
- **Confidentialité et documentation :** aucune colonne de `drop_columns` chargée ; toute colonne chargée décrite dans le manifeste, et aucune colonne décrite qui n'existe pas.
- **Intégrité :** un événement par ligne d'origine et aucun `event_id` répété.
- **Couverture minimale :** spatiale, H3 et temporelle, par source, au regard des minimums déclarés.
- **Domaine :** événements dans l'emprise de Toronto ; tests de colonne du manifeste (plage de valeurs, taux de conversion).
- **Cohérence du noyau :** signaux présents à tous les niveaux attendus ; normalisateurs couvrant tous les *wards* et km de rue dans la plage attendue.

### 3.6 Catalogue du portail

Le workflow `catalogo.yml` lit chaque jour les métadonnées des 557 jeux du portail et produit `public/catalogo.json`, utilisé par la recherche à facettes de l'interface. Les 71 jeux disposant d'un fichier dans la couche Study apparaissent comme « prêts à croiser » ; les autres peuvent être demandés (`/api/pedidos`), et la file oriente les prochaines ingestions.

---

## 4. Modèle de données : axes communs

| Table | Grain | Rôle |
| :--- | :--- | :--- |
| `catalog_datasets` | 1 par jeu | Manifeste, nombre de lignes, couverture spatiale et temporelle mesurée |
| `catalog_concepts` | 1 par concept | Comment croiser (p. ex. « rue », « service public »), avec les colonnes de chaque source |
| `events` | 1 par enregistrement | `event_id`, `located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`, `t_start`, `t_end` |
| `event_cells` | événement linéaire × cellule | Mètres de ligne dans chaque cellule H3 |
| `signals` | unité × période × jeu × métrique × dimension | Base des corrélations, anomalies et décalages |
| `normalizers` | cellule et *ward* | Superficie, km de rue, points d'adresse |

Pourquoi cela fonctionne : avec N sources, les croisements par paires exigeraient N(N-1)/2 jointures écrites et maintenues à la main. Avec des axes communs, chaque source est reliée une fois et toute paire se croise par `h3_9`, `ward`, `centreline_id` ou le mois. La couche Study du lakehouse suit le même contrat et entre sous forme de vues sur des fichiers Parquet locaux (`lib/db/study_sql.ts`).

---

## 5. Base analytique en production

### 5.1 Origine du fichier (`lib/db/source.ts`, `lib/db/version.ts`)

- `DUCKDB_BASE_URL` pointe vers le jeu de données public. Au démarrage à froid, la fonction lit `db/current.json`, télécharge le `.duckdb` sur le disque temporaire dans un fichier partiel et le renomme à la fin, ce qui ne laisse jamais une base tronquée.
- `SourceTracker` relit le pointeur toutes les 15 minutes en arrière-plan. Quand la version change, il télécharge la nouvelle sans bloquer les requêtes et bascule ; l'ancien fichier est supprimé une fois les requêtes en cours terminées.
- Le chemin du pointeur est validé (seulement `db/<fichier>`, sans remonter d'un dossier) avant de devenir une URL.
- Avant de télécharger une nouvelle version, il vérifie l'espace libre sur le disque temporaire (512 Mo, partagés avec la couche Study).

### 5.2 Connexion verrouillée (`lib/db/connection.ts`)

- Instance DuckDB en lecture seule, 2 fils d'exécution, requêtes limitées à 5 s et 10 000 lignes (le SQL est enveloppé dans un `LIMIT` externe de plafond + 1 pour détecter la troncature).
- `allowed_directories` restreint au répertoire des sources Study ; ensuite `enable_external_access = false` et `lock_configuration = true`, ce qui empêche le SQL lui-même de rouvrir l'accès.
- **Baux** (`lib/db/lease.ts`) : compte des requêtes en cours par instance ; une instance remplacée (nouvelle base ou sources changées) ne se ferme qu'une fois inactive.
- **Cache de résultats** (`lib/db/cache.ts`) : clé formée de la version des données, du SQL normalisé, des paramètres et du plafond de lignes, de sorte qu'un résultat de l'ancienne base ne répond jamais pour la nouvelle.

### 5.3 Couche Study à la demande (ADR-002)

Les sources choisies par l'utilisateur sont téléchargées du lakehouse dans un répertoire doté de son propre budget disque (360 Mo par défaut). Quand l'espace manque, les moins utilisées partent en premier (LRU). Chaque source devient une vue sur le Parquet local, avec les mêmes axes que les sources organisées.

---

## 6. Agent d'IA

### 6.1 Parcours d'une question (`app/api/chat/route.ts`)

```
POST /api/chat
  ├─ même origine ? taille du corps ? débit par IP ? quota quotidien ?
  ├─ validation de l'entrée (Zod) et langue
  ├─ filtre de périmètre : règles ; cas douteux ─► classificateur court sans outils
  │    └─ hors sujet ─► réponse fixe avec suggestions (sans modèle principal)
  ├─ contexte : seulement la nouvelle question + résumés signés (HMAC) des réponses précédentes
  ├─ catalogue filtré par les sources de l'étude (jusqu'à 5) + périmètre (ward, période)
  ├─ sélections citées : revalidées contre le catalogue
  ├─ instructions : prompt versionné (prompts/v5) + langue + profil + sélections
  ├─ streamText avec prepareStep (routage par étape)
  │    ├─ outils typés : describe_catalog, triage_verdict, analysis_plan,
  │    │   query_data, rank_by, trend_over_time, kpi_summary, show_on_map,
  │    │   show_points, run_query, cross_selections, suggest_next_steps
  │    └─ chaque sortie devient le composant React du même nom
  ├─ filtre de narration : écarte les « Je vais calculer... » des étapes qui appellent un outil
  ├─ à la fin : vérification des chiffres, termes causaux, suggestions produites par le code,
  │    résumé signé dans les métadonnées, événement chat_turn dans le journal
  └─ erreur ─► message clair (limite d'usage distinguée des autres cas)
```

### 6.2 Routage entre les étapes (`lib/analyst/routing.ts`)

L'étape suivante est décidée par le résultat du dernier outil, pas par le texte du modèle :

| Situation | Étape suivante |
| :--- | :--- |
| Première étape | Triage et catalogue seulement, avec appel obligatoire (`toolChoice: required`) |
| Verdict « étude » | `analysis_plan` obligatoire |
| Plan établi | Le modèle se contente d'écrire ; rien ne s'exécute avant l'approbation de l'utilisateur |
| « reformuler » ou « irréalisable » | Le modèle écrit seulement l'explication et les alternatives |
| « direct » | Outils de requête, sans plan |
| Limite de requêtes atteinte | Outils de réponse seulement |

### 6.3 Modèles et repli (`lib/llm.ts`, `lib/llm_groups.ts`, `lib/llm_retry.ts`)

- **Ordre des modèles :** `OPENROUTER_LLM_MODEL_001` à `004`, éventuellement suivis de modèles d'un fournisseur compatible OpenAI. OpenRouter reçoit des groupes d'au plus 3 modèles dans le paramètre `models` ; modèles gratuits (suffixe `:free` et routeur `openrouter/free`) et payants ne partagent jamais un groupe, pour qu'un 429 du quota gratuit ne masque pas l'erreur réelle du modèle payant.
- **Profils :** « principal » (triage, plan, requêtes) et « rapide » (classification du périmètre, rédaction finale).
- **Échec avant le streaming :** passage au groupe suivant (modèle retiré du catalogue, quota, crédit insuffisant).
- **Fenêtre de contexte :** à chaque appel, les modèles à fenêtre plus petite (`CONTEXT_LIMITS`, p. ex. `openrouter/free` à 200K) sortent du groupe si la requête estimée n'y tient pas, avec 10 % de marge.
- **Outil obligatoire :** aux étapes où un appel d'outil est exigé, la réponse est vérifiée en entier avant de poursuivre ; sans l'appel exigé, nouvel essai dans le même groupe puis dans les suivants, jusqu'à 3 réponses reçues ; les erreurs de groupe reviennent en quelques millisecondes et ne consomment pas d'essai, si bien que toute la chaîne est parcourue. L'événement `tool_choice_retry` est journalisé. Cela absorbe les modèles gratuits qui répondent en texte au lieu d'appeler l'outil.

### 6.4 Un contexte qui ne fait pas confiance au client (`lib/chat/context.ts`, `lib/chat/history.ts`)

Le navigateur conserve la conversation pour l'affichage, mais n'importe quel client peut forger des messages. Le serveur n'accepte donc, des échanges précédents, que les résumés qu'il a lui-même signés par HMAC à la fin de chaque tour (question, réponse, fiche de recherche, échantillon de résultats), valables 24 h. La liste des tests statistiques de la session circule de la même façon.

### 6.5 Vérification des chiffres (`lib/chat/grounding.ts`)

À la fin du tour, chaque nombre cité dans le texte final est recherché parmi les valeurs renvoyées par les outils, y compris les totaux, écarts, variations et rapports simples entre elles, avec la tolérance de l'arrondi affiché. Ce qui n'est pas retrouvé devient un avertissement discret sur le message et entre dans le journal du tour.

---

## 7. Module Analyste

```
question
  └─ triage ──┬─ direct ────────► requêtes ─► réponse
              ├─ reformuler ────► explication + alternatives
              ├─ irréalisable ──► explication + ce qui manque
              └─ étude ─────────► plan ─► aperçu sur échantillon ─► approbation
                                                 └─► exécution ─► revue critique ─► présentation
```

### 7.1 Triage (`lib/analyst/triage.ts`)

Le modèle classe la question (type, sources, champs, mécanisme). Les règles vérifient chaque critère contre le catalogue et décident du verdict :

- **Sources et champs :** doivent exister ; les colonnes remplies sous le minimum ne peuvent soutenir ni classement ni croisement.
- **Couverture :** la couverture spatiale et temporelle doit atteindre le périmètre demandé.
- **Questions causales :** sans mécanisme plausible, elles sont reformulées en association.
- **Métriques :** demandées sans appui dans les données (p. ex. coût au m² sans superficie), elles mènent au verdict irréalisable, avec ce qui manquerait.

### 7.2 Plan d'analyse (`lib/analyst/plan.ts`)

- Revalide la proposition du modèle contre le catalogue et choisit la méthode (cooccurrence, décalage, corrélation, anomalies).
- Applique la normalisation obligatoire (par km de rue, superficie ou adresses) et fixe l'unité spatiale et la période.
- Estime le coût de l'exécution et fixe la taille de l'échantillon de l'aperçu.
- L'utilisateur peut modifier le plan avant de l'approuver.

### 7.3 Aperçu, approbation et exécution (`lib/analyst/study.ts`, `lib/analyst/study_sql.ts`)

- L'aperçu exécute le même SQL sur un échantillon et montre si l'étude complète a une chance de dire quelque chose.
- L'exécution complète n'a lieu qu'après approbation explicite (`/api/estudo`).
- Le SQL est construit à partir de tables fixes d'identifiants validés par le plan ; les valeurs passent toujours en paramètres. Le SQL ne fait qu'agréger ; le test statistique s'exécute en TypeScript.

### 7.4 Présentation (`lib/analyst/presentation.ts`)

Le modèle propose un composant ; les règles le choisissent d'après la forme des données (série temporelle, classement, carte, indicateur, tableau) et consignent chaque correction apportée.

---

## 8. Méthodes statistiques et revue critique

### 8.1 Méthodes (`lib/analyst/stats.ts`)

| Méthode | Question traitée | Test contre le hasard |
| :--- | :--- | :--- |
| `coOccurrence` | Deux types d'événements tombent-ils dans la même unité et la même fenêtre de temps plus qu'attendu ? | Permutation temporelle : chaque événement de B garde son unité et reçoit une période tirée de la distribution globale de B, ce qui intègre déjà l'effet « un lieu animé a plus de tout » |
| `leadLag` | Un signal en précède-t-il un autre ? De combien de périodes ? | Corrélation croisée A(t) x B(t + k) après retrait des effets d'unité et de période ; hasard estimé en permutant les séries de B entre unités |
| `correlate` | Deux mesures varient-elles ensemble entre unités ? | Spearman avec intervalle par bootstrap et valeur p par permutation ; avec des blocs (cellule parente H3 rés. 7), permutation et bootstrap respectent l'autocorrélation spatiale |
| `anomalies` | Quelles unités se sont écartées de leur propre profil ? | Écart à la moyenne des 12 périodes précédentes, avec un plancher de bruit de Poisson et la même période de l'année précédente comme référence ; alerte seulement si le score dépasse le seuil et si la valeur q de Benjamini-Hochberg respecte le FDR |

- Générateur pseudo-aléatoire à graine fixe (`rng`) : la même étude donne la même valeur p.
- La statistique est testée avec des effets synthétiques connus (un effet implanté doit être détecté ; des données mélangées, non).

### 8.2 Comparaisons multiples dans la session (`lib/analyst/session.ts`)

Qui teste beaucoup d'hypothèses finit par en trouver une « significative » par hasard. Chaque étude voit sa valeur p corrigée par Benjamini-Hochberg au regard des tests précédents de la même session. La liste circule signée ; le client peut l'écarter en entier, mais ne peut pas en retirer un test.

### 8.3 Revue critique (`lib/analyst/review.ts`)

Règles déterministes, sans LLM, appliquées au plan revalidé et aux chiffres du résultat :

- **Normalisation :** la normalisation obligatoire a-t-elle été appliquée ?
- **Hasard :** l'effet dépasse-t-il nettement le hasard, après correction des comparaisons multiples ?
- **Échantillon et couverture :** l'échantillon est-il large et la couverture suffisante ?
- **Échelle spatiale :** le résultat tient-il quand l'échelle spatiale change ?

Le résultat est l'un de trois niveaux, avec les raisons affichées : **Descriptif**, **Association faible** ou **Association cohérente**. Il n'existe pas de niveau causal.

---

## 9. Interface

### 9.1 Mise en page en trois colonnes (`components/chat/ChatApp.tsx`)

| Colonne | Contenu |
| :--- | :--- |
| Barre latérale (`components/layout/Sidebar.tsx`) | 1. Sources de l'étude (catalogue complet, jusqu'à 5) ; 2. Périmètre (région et période avec curseur à deux poignées) ; 3. Mode de fonctionnement (Simple, Analyste, Scientifique) ; thème et langue en pied ; repliable en rail d'icônes |
| Centre | Chat avec le traitement replié par défaut (triage qui a validé la question, lecture du catalogue, outils en cours) et les résultats en vue ; zone de saisie avec autocomplétion des sélections par `@` |
| Panneau (`components/study/StudyPanel.tsx`) | Carte, Données, Artefacts et Carnet ; rail toujours visible, largeur réglable par glisser, avec des limites qui préservent le chat |

La mise en page réagit à la largeur réelle du chat grâce aux container queries de Tailwind 4, et pas seulement à la largeur de la fenêtre.

### 9.2 Generative UI

Chaque outil renvoie des données structurées, et `components/tools/registry.tsx` associe le nom de l'outil à son composant : `triage_verdict` devient la carte de triage, `analysis_plan` le plan modifiable, `rank_by` le classement, `trend_over_time` la série, `show_on_map` la carte de cellules H3 (MapLibre avec le fond de carte OpenFreeMap, sans clé, et la géométrie via h3-js), `cross_selections` le tableau d'intersection. L'exploration d'un élément exécute des requêtes prédéfinies, sans LLM (`/api/drilldown`).

### 9.3 Onglet Données (`components/study/Tabela.tsx`)

- **Grille :** pagination côté serveur (`/api/tabela`), tri sur plusieurs colonnes et filtre avancé ET/OU.
- **Colonnes :** choix des colonnes visibles et mise en forme conditionnelle.
- **Profil de colonne :** taux de remplissage, valeurs distinctes, quartiles, histogramme et valeurs les plus fréquentes, calculés sous le filtre en cours.
- **Sorties :** export CSV, « voir la requête » pour reproduire hors de l'application et épinglage dans le carnet.

### 9.4 État dans le navigateur (`components/study/stores.ts`)

Des magasins construits sur `useSyncExternalStore` conservent sources, périmètre, mode, mise en page, sélections et conversation. L'état qui définit l'étude vit dans l'URL (partageable) ; le reste vit dans le `localStorage`, synchronisé entre onglets par l'événement `storage`.

---

## 10. Sélections enregistrées et croisement par axe

- **Enregistrer :** conserve sous un nom le filtre en cours de l'onglet Données : source, conditions, région, période, total et version des données. La sélection est immuable : modifier le filtre ensuite ne la change pas, et l'interface distingue « sélection enregistrée (lecture seule) » de « filtre temporaire ».
- **Citer :** dans le prompt, par son nom, entre guillemets ou avec `@`. Jusqu'à 4 par question, sans distinction de casse ni d'accents.
- **Revalider :** le serveur vérifie chaque filtre contre le catalogue avec les mêmes règles que l'onglet Données (`lib/chat/selecoes.ts`).
- **Croiser :** `cross_selections` compte chaque sélection sur un axe commun (*ward*, cellule H3, mois ou tronçon de rue) et marque les clés présentes dans toutes, qui forment l'intersection (`lib/tools/cross_selections.ts`, `lib/study/selecao.ts`).

Des sources différentes ne partagent pas d'identifiant d'enregistrement. « Être dans les deux » signifie donc la même clé d'axe avec des enregistrements dans les deux, et la réponse indique l'axe utilisé. Si la base a changé depuis l'enregistrement de la sélection, la réponse montre le total d'alors et celui d'aujourd'hui.

---

## 11. Sécurité et garde-fous

| Menace | Contrôle |
| :--- | :--- |
| SQL malveillant ou accidentel venant de l'IA | Session en lecture seule, accès externe désactivé et verrouillé, `allowed_directories`, temps et lignes bornés ; tests dans `tests/db-guardrails.test.ts` |
| Injection d'identifiants | Identifiants pris seulement dans des tables fixes validées contre le catalogue ; valeurs en paramètres |
| Contexte forgé par le client | Résumés et tests de la session signés par HMAC, valables 24 h |
| Abus et coût | Même origine, taille maximale du corps, limite par IP, quota quotidien, budget quotidien en dollars lu auprès d'OpenRouter (au-delà, modèles gratuits seulement) |
| Questions hors sujet | Filtre de périmètre avant le modèle principal |
| Hallucination numérique | Chiffres du texte vérifiés contre les résultats des outils |
| Conclusions causales injustifiées | Triage qui reformule, revue sans niveau causal, détection des termes causaux |
| Données personnelles | `drop_columns` dans les manifestes ; colonnes jamais chargées |
| Secrets | Lecture de la base sans identifiants ; `HF_TOKEN` seulement dans GitHub Actions ; clés OpenRouter seulement dans l'environnement Vercel |

---

## 12. Internationalisation

Le site fonctionne entièrement en portugais, en anglais et en français :

- **Textes de l'interface :** la clé est le texte portugais lui-même (`t("...")`, `m("...")`), avec les traductions dans `lib/i18n/en.ts` et `fr.ts`.
- **Cohérence :** un test échoue s'il manque une traduction ou si une clé est inutilisée (`scripts/i18n-keys.mjs --missing`).
- **Manifestes :** portent titres et descriptions en anglais et en français dans le bloc `i18n`.
- **Recherche dans le catalogue :** ignore les accents et utilise des synonymes pt/en, avec les règles de pluriel des deux langues.
- **Réponses du modèle :** produites dans la langue de la page, avec les niveaux de confiance traduits.
- **Évaluation du triage :** dispose de jeux de questions dans chaque langue (`eval/questions.en.yml`, `eval/questions.fr.yml`).

---

## 13. Observabilité et coût

- **Événements JSON structurés** (`lib/events.ts`) :
  - `chat_turn` : latence, modèles, verdict, outils, requêtes, jetons, coût, chiffres vérifiés et non vérifiés, termes causaux.
  - `feedback` : avis utile ou non utile de l'utilisateur.
  - `tool_choice_retry`, `db_version_switch` et `grounding_violation`.
- **Synthèse des événements :** `npm run events:summary -- logs.txt` résume un export de journaux et sort avec le code 2 au-delà de 80 % du budget quotidien.
- **`/api/health` :** origine et version de la base, temps de téléchargement, démarrage à froid et requête témoin.

---

## 14. Qualité : tests et évaluations

| Couche | Outil | Couverture |
| :--- | :--- | :--- |
| Unitaire (TypeScript) | `node:test` avec `--experimental-strip-types`, sans base | Triage, plan, présentation, routage, statistique (effets synthétiques), revue, session BH, version de la base, baux, vérification des chiffres, i18n, sélections, nouvel essai d'outil avec modèle simulé |
| Base (TypeScript) | `npm run test:db` sous Linux, contre la base générée | Garde-fous (tentatives d'écriture, accès externe, changement de configuration), outils de l'agent, onglet Données |
| Ingestion (Python) | pytest | Validation des manifestes, noyau (échantillonnage des lignes, recherche), tests de données, réponses de référence |
| Triage (LLM) | `npm run eval` | 34 questions par langue, y compris de mauvaises questions avec verdict attendu |
| Exactitude (LLM) | `npm run eval:golden -- URL --runs 3` | Réponses numériques contre des réponses de référence calculées dans la base même ; pass^k mesure la constance entre répétitions |
| Études (LLM) | `scripts/eval-study.mjs` | Flux complet : triage, plan, aperçu et exécution |

Les évaluations avec LLM s'exécutent contre un déploiement et consomment le quota OpenRouter ; c'est pourquoi elles restent hors de la CI et s'exécutent à la demande.

---

## 15. CI/CD et exploitation

| Workflow | Déclencheur | Rôle |
| :--- | :--- | :--- |
| `ci.yml` | push et PR | Lint, types, tests unitaires et tests de l'ingestion |
| `phase1-poc.yml` | push | Génère la base sous Linux (extensions `spatial` et `h3`) et exécute `test:db` |
| `ingest.yml` | dispatch du lakehouse, cron quotidien, manuel | Génère, teste et publie la base versionnée |
| `catalogo.yml` | cron quotidien | Met à jour le catalogue du portail et commite s'il a changé |

- **Déploiement :** un push sur `main` publie en production sur Vercel ; les autres branches produisent des aperçus.
- **Données :** une nouvelle version de la base n'exige aucun déploiement, car les instances basculent seules grâce au pointeur.
- **Retour arrière des données :** il suffit de pointer `db/current.json` vers l'une des versions conservées.

---

## 16. Carte du dépôt

| Chemin | Contenu |
| :--- | :--- |
| `app/` | Next.js App Router : page et routes `/api/*` |
| `components/chat/` | Application de chat, saisie, traitement replié |
| `components/layout/` | Barre latérale et icônes SVG |
| `components/study/` | Panneau, carte, onglet Données, sélections, catalogue, carnet, artefacts, magasins d'état |
| `components/tools/` | Un composant par outil et le registre |
| `lib/analyst/` | Triage, plan, étude, statistique, revue, session, routage, présentation |
| `lib/chat/` | Contexte signé, périmètre, budget, sources, découpage, sélections, vérification des chiffres, narration, suggestions |
| `lib/db/` | Origine et version de la base, connexion verrouillée, cache, baux, couche Study |
| `lib/queries/`, `lib/tools/` | Constructeurs de requêtes et outils de l'agent |
| `lib/i18n/` | Traductions |
| `lib/llm*.ts` | Modèles, groupes, repli et nouvel essai |
| `ingestion/` | Pipeline Python : catalogue, noyau, tests de données, dictionnaire, empreinte, réponses de référence |
| `catalog/` | Schéma, manifestes, concepts et tables de normalisation |
| `db/clean/` | SQL de nettoyage par source |
| `prompts/` | Prompts système versionnés (v1 à v5) |
| `eval/` | Questions, verdicts attendus et réponses de référence |
| `scripts/` | Publication de la base, évaluations, synthèse des événements, clés i18n |
| `tests/` | Tests TypeScript |
| `docs/` | ADR, dictionnaire de données, études de parcours et propositions d'interface (en portugais) |

---

## 17. Décisions et compromis

| Décision | Alternative envisagée | Raison |
| :--- | :--- | :--- |
| DuckDB embarqué, fichier téléchargé au démarrage à froid | MotherDuck ; ClickHouse Cloud ; base dans le paquet de la fonction | Coût nul, extensions spatiales, lecture seule par nature, mise à jour sans déploiement (ADR-001) |
| Base servie par un jeu de données public Hugging Face | Vercel Blob (suspendu pour dépassement du quota de transfert) ; GitHub Release (un dépôt privé exigerait un jeton) | Lecture sans identifiants et sans quota de transfert ; les données sont déjà publiques et exemptes de colonnes personnelles |
| Couche Study à la demande | Tout dans la base organisée | Garde le fichier principal léger ; disque avec budget et LRU (ADR-002) |
| Axes communs et manifestes | Jointures par paires | Croissance linéaire avec le nombre de sources |
| Règles déterministes pour verdicts et confiance | Laisser le modèle décider | Testable, reproductible et indépendant de la qualité du modèle |
| Statistique en TypeScript, le SQL ne fait qu'agréger | Tests en SQL | Permutation à graine fixe et tests avec effets synthétiques |
| Contexte signé côté client | Session côté serveur | Fonctions sans état sur Vercel, sans service supplémentaire |
| Registre de composants maison | Bibliothèque de chat prête à l'emploi | Contrôle total des états des outils et moins de dépendances |
| Modèles gratuits avec repli et nouvel essai | Un modèle payant fixe | Coût nul ; la qualité est mesurée par les évaluations, pas présumée |
