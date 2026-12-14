[Português](Roadmap_Toronto-Generative-UI.md) | [English](Roadmap_Toronto-Generative-UI.en.md) | **Français**

# Feuille de route — Toronto Generative UI

**Produit :** Plateforme de croisement de sources multiples sur les données ouvertes de Toronto, avec une IA analyste
**Dépôt :** `belarmino85/toronto-data-insights`
**Durée totale :** 10 semaines (temps partiel, ~6–10 h/semaine)
**Version :** 3.0 — alignée sur le PRD v3.0
**Date :** 11 décembre 2026

---

## Ce qui a changé par rapport à la v2.0

- **Durée portée de 8 à 10 semaines.** Le noyau d'axes communs, le module Analyste et le fil de découvertes sont un travail nouveau ; les comprimer en 8 semaines sacrifierait la rigueur, qui fait la différence du projet.
- **Ordre inversé : les données avant le chat.** Événements, signaux et catalogue (Phase 2) sont le socle ; le chat (Phase 3) lit le catalogue dès sa naissance.
- **L'Analyste obtient trois phases propres :** triage et plan (Phase 4), aperçu et outils analytiques (Phase 5), revue critique et rigueur statistique (Phase 6).
- **Preuve d'extensibilité explicite** (Phase 7) : un 6e jeu de données entre avec un manifeste seulement.
- Le jeu d'évaluation inclut de **mauvaises questions** avec verdict attendu dès la Phase 4.

---

## Vue d'ensemble des phases

| Phase | Semaine | Orientation | Livrable principal |
| :--- | :--- | :--- | :--- |
| **Phase 1** | 1 | Fondations + preuve de concept de la base + format du manifeste | ADR-001 décidé ; schéma du manifeste ; squelette sur Vercel |
| **Phase 2** | 2 | Noyau de données | Manifestes des 5 jeux ; `events`, `signals`, `normalizers` ; workflow d'ingestion |
| **Phase 3** | 3 | Chat et voie rapide | Outils de requête avec composants ; `describe_catalog` ; exploration |
| **Phase 4** | 4 | Analyste : triage et plan | Verdicts ; carte de plan ; critères de présentation ; première évaluation |
| **Phase 5** | 5 | Analyste : aperçu et outils analytiques | Aperçu sur échantillon ; approbation ; `co_occurrence`, `lead_lag`, `correlate`, `anomalies` |
| **Phase 6** | 6 | Analyste : revue critique et rigueur | Liste de contrôle de revue ; permutation ; Benjamini-Hochberg ; niveaux de confiance |
| **Phase 7** | 7 | Découvertes, territoire et extensibilité | Fil de découvertes ; fiche de territoire ; module Dig-Once ; 6e jeu par manifeste seulement |
| **Phase 8** | 8 | Qualité de l'IA, sécurité et performance | `eval` ≥ 90 % ; `qa` ; garde-fous testés ; cibles de latence |
| **Phase 9** | 9 | Automatisation de bout en bout et documentation | Déclenchement par le lakehouse ; 7 jours sans échec ; README, ADR, guide « comment ajouter un jeu de données » |
| **Phase 10** | 10 | Démonstration et lancement public | Vidéo de démonstration ; dépôt public |

---

## Détail semaine par semaine

### Phase 1 — Semaine 1 : fondations, base et format du manifeste

**Objectif :** Choisir la base avec des chiffres réels et définir le contrat que suivra chaque jeu de données.

**Tâches :**
- Structure du dépôt : `app/`, `components/tools/`, `lib/tools/`, `lib/analyst/`, `lib/queries/`, `catalog/datasets/`, `catalog/maps/`, `db/`, `ingestion/`, `eval/`, `docs/adr/`, `tests/`
- `AGENTS.md`/`CLAUDE.md` avec objectif, commandes et règles (« la base impose les limites » ; « aucune étude sans triage ni aperçu »)
- Next.js + TypeScript + Tailwind + AI SDK (shadcn/ui et assistant-ui évalués et écartés) ; `.env.example` validé au démarrage
- **Schéma du manifeste** (`catalog/schema.json`) avec validation : `space.strategy`, `time`, `dimensions`, `metrics`, `drop_columns`, `coverage_notes`
- **Preuve de concept de l'ADR-001 :** générer un fichier DuckDB avec les tables d'origine + extensions `spatial` et `h3` ; mesurer la taille du paquet et le démarrage à froid sur une route Vercel ; en cas de dépassement des limites, mesurer MotherDuck Lite
- `docs/adr/001-banco-analitico.md` avec les mesures

**Critère de sortie :** ADR-001 commité ; manifeste d'exemple validé contre le schéma ; route de santé sur Vercel qui répond.

---

### Phase 2 — Semaine 2 : noyau de données

**Objectif :** Tous les jeux reliés aux axes communs, générés automatiquement à partir des manifestes.

**Tâches :**
- Manifestes des 5 jeux (avec `drop_columns` pour les contacts de `road_resurfacing`)
- Nettoyage SQL propre à chaque source : révision la plus récente des permis ; coût déclaré numérique ; dates valides des coupes ; `client_group` ; `condition_class`
- Générateur générique à partir du manifeste :
  - `events` (H3 rés. 9, *ward*, `centreline_id`, `t_start`, `t_end`)
  - `signals` (cellule × mois × jeu × métrique × dimension)
  - `catalog_datasets` avec couverture spatiale et temporelle mesurée
  - commentaires du schéma en portugais
- `normalizers` : superficie, km de rue (de `toronto_centreline`) et points d'adresse par cellule et par *ward*
- Tests de données dérivés du manifeste (contrat de colonnes, couverture minimale, signaux non vides)
- Workflow `.github/workflows/ingest.yml` : `repository_dispatch` + cron `23 14 * * *` + manuel ; saute l'exécution quand `status.json` n'a pas changé ; ticket en cas d'échec

**Critère de sortie :** Une exécution manuelle génère le noyau complet et réussit les tests ; la couverture mesurée correspond à celle du PRD (≥ 94 % permis, ≥ 99 % coupes). Mesuré le 11/12/2026 : permis 91,0 % (les 94 % portaient sur les lignes brutes, révisions comprises ; l'écart est documenté dans le manifeste) et coupes 99,35 %.

---

### Phase 3 — Semaine 3 : chat et voie rapide

**Objectif :** Requêtes directes traitées par des composants, au-dessus du noyau.

**Tâches :**
- `/api/chat` avec `streamText`, modèles `:free` avec repli et sélecteur de modèle ; prompt système dans `prompts/v1/`
- `describe_catalog` : lit `catalog_datasets` et les commentaires (sources, axes, métriques, réserves)
- Outils avec schéma zod, énumérations générées à partir du catalogue, requête prédéfinie et composant du même nom : `rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`, `run_query` (plan B), `suggest_next_steps`
- `/api/drilldown` sans LLM
- Session DuckDB verrouillée (lecture seule, sans accès externe, limites)

**Critère de sortie :** Les requêtes directes du jeu d'évaluation répondent avec le bon composant. Mesuré le 12/12/2026 en production (`eval/direct_questions.yml`, `node scripts/eval-chat.mjs`) : 12/12 avec l'outil et le jeu attendus, sans erreur d'outil ni langage causal ; temps total par question avec une médiane de 11,6 s et un p90 de 16,3 s (modèle gratuit, plusieurs appels d'outil par réponse). OpenRouter accepte au plus 3 modèles dans son repli natif : les modèles 001 à 003 y figurent et l'application tente le 004 si le groupe échoue avant le streaming. Reste pour la Phase 4 : les modèles narrent encore avant d'appeler les outils malgré le prompt.

---

### Phase 4 — Semaine 4 : Analyste — triage et plan

**Objectif :** L'IA évalue la question de façon critique avant tout travail lourd.

**Tâches :**
- `lib/analyst/triage.ts` : liste de contrôle du PRD (section 8.2) avec **des règles déterministes issues du catalogue** (existence des données, chevauchement spatial et temporel, granularité, couverture, échantillon minimal estimé) + classification du type de question et du mécanisme plausible par le LLM
- Composants `triage_verdict` (répondre directement, reformuler avec boutons d'alternatives, irréalisable avec ce qui manque) et `analysis_plan`
- `lib/analyst/presentation.ts` : règles de forme de présentation (PRD, section 8.6) qui valident et corrigent la proposition du modèle
- `eval/questions.yml` avec au moins 30 questions (moitié mauvaises ou irréalisables, moitié légitimes) et verdict attendu
- `npm run eval` mesurant les verdicts du triage et le choix d'outil

**Critère de sortie :** Triage correct à ≥ 80 % dans les deux groupes (cible finale de 90 % en Phase 8) ; plan affiché pour toute question classée comme étude. Mesuré le 12/12/2026 en production (`npm run eval`, 32 questions, modèle gratuit) : 32/32 lors de la série finale (légitimes 15/15, mauvaises 17/17), plan affiché pour les 6 questions d'étude, aucun texte causal ; médiane de 19 s par question. Il y a eu quatre séries : 22, 19, 25 et 29 bonnes réponses avant les corrections des règles (détail dans les commits). Ce qui a changé dans la conception pendant la phase :
- le triage est la première étape de toute question, imposée par le serveur (`prepareStep`), et le plan est obligatoire après un verdict « étude » ;
- le modèle ne fait que classer ; les manques sont séparés en sources et colonnes, et ce qui serait nécessaire pour prouver une cause ou une faute ne compte pas ;
- dans une étude, une colonne absente devient un avertissement ; une source absente est irréalisable ; juger des entreprises prévaut et devient reformuler ;
- un nom de champ inventé revient comme erreur avec les noms valides, pour que le modèle corrige ;
- l'ingestion mesure la couverture de chaque dimension et du nouveau champ `attributes` des manifestes (constructeur : 5,4 % des permis).
Une série de 32 questions épuise la fenêtre de limite par IP (30 en 10 minutes) : l'évaluation des requêtes directes doit attendre la fenêtre suivante. Les 12 requêtes directes de la Phase 3 restent à 12/12, mais le triage obligatoire coûte une étape de plus : la médiane est passée de 11,6 s à environ 18 s. Piste pour la Phase 8 : triage par règles seulement (sans appel au modèle) quand la question ne présente aucun signe d'étude.

---

### Phase 5 — Semaine 5 : Analyste — aperçu et outils analytiques

**Objectif :** Montrer la forme du résultat sur un échantillon avant d'engager des ressources, et disposer des méthodes de croisement.

**Tâches :**
- Outils analytiques sur `events`/`signals` : `co_occurrence`, `lead_lag`, `correlate`, `anomalies`
- Tests avec **des données synthétiques à effet connu** (un effet implanté doit être trouvé ; du bruit pur, non)
- Stratégies d'échantillonnage (spatiale, temporelle, aléatoire à graine) et composant marqué « APERÇU »
- Estimation du coût (lignes, temps, appels au LLM) à partir du catalogue
- Flux d'approbation : boutons Exécuter en entier / Ajuster le plan / Annuler ; budget approuvé vérifié sur le serveur
- Cache des résultats par (plan, version des données)

**Critère de sortie :** La question « les coupes de chaussée surviennent-elles sur des rues récemment resurfacées plus que le hasard ne l'explique ? » parcourt triage → plan → aperçu → approbation → exécution. Vérifié le 12/12/2026 en production, par l'interface (boutons Générer l'aperçu et Exécuter en entier) et par `scripts/eval-study.mjs`. Lors de la série finale du script, 5 des 6 questions d'étude de `eval/questions.yml` ont parcouru tout le flux ; la sixième (q15) est restée sans réponse du modèle dans le chat et est passée une fois répétée. Aperçus et exécutions complètes prennent de 0,2 à 1,8 s. Pour la question du critère, par cellule H3 et avec une fenêtre de 2 ans : 33 356 paires contre 33 698 attendues au hasard, rapport 0,99, dans la plage du hasard (0,989 à 1,01) ; le niveau reste Descriptif jusqu'à la revue critique de la Phase 6. Décisions prises pendant la phase (détail dans le PRD, sections 8.4, 8.8 et 8.9) :
- les méthodes s'exécutent sur le serveur par bouton, et non comme outils du modèle ; aperçu et exécution ne font aucun appel au modèle ;
- le SQL ne fait qu'agréger `signals` ; la statistique s'exécute dans des fonctions pures à graine fixe, testées avec un effet implanté et avec du bruit pur ;
- l'échantillon tire des unités spatiales, pas des événements ;
- le serveur reconstruit le plan et refuse d'exécuter si le coût approuvé a changé ;
- nouvelles règles du plan : cooccurrence dans la même cellule, décalage seulement avec une série mensuelle, normalisation seulement là où des unités sont comparées entre elles.

---

### Phase 6 — Semaine 6 : Analyste — revue critique et rigueur

**Objectif :** Aucun résultat n'atteint l'utilisateur sans revue technique.

**Tâches :**
- `lib/analyst/review.ts` : vérifications déterministes (échantillon minimal, attendu au hasard, normalisation, saisonnalité, artefacts, Simpson, couverture)
- Permutation pour l'attendu au hasard ; Benjamini-Hochberg en présence de tests multiples
- Second appel au LLM dans un rôle de relecteur (reçoit le plan, les chiffres et la liste de contrôle ; renvoie approbation, rétrogradation ou blocage motivé)
- Niveaux de confiance (Descriptif, Association faible, Association cohérente) et filtre de langage causal
- Composant de résultat d'étude : graphique d'effet, méthode, SQL, échantillon, réserves, niveau de confiance
- Registre reproductible de chaque étude (question, plan, SQL, graine, version des données)

**Critère de sortie :** Les études à effet synthétique implanté ressortent en « Association cohérente » ; les études sur du bruit ressortent en « Descriptif » ou sont bloquées.

---

### Phase 7 — Semaine 7 : découvertes, territoire et extensibilité

**Objectif :** La plateforme cherche d'elle-même, permet de parcourir le territoire et prouve qu'elle accepte de nouvelles sources sans code.

**Tâches :**
- Tâche de découvertes dans l'ingestion (PRD, section 9) avec revue critique et table `findings`
- Fil de découvertes (page sans LLM) avec un bouton « approfondir dans le chat »
- Fiche de territoire : recherche par adresse, rue ou *ward* ; signaux de toutes les sources sur une frise et une carte ; bouton « étudier ce lieu »
- Module Dig-Once : outils et règles de découverte pour coupes × resurfaçage
- **Preuve d'extensibilité :** ajouter un 6e jeu (`road_restrictions` ou `climate_daily_toronto`) **avec un manifeste seulement** et montrer un nouveau croisement dans le chat sans modifier le code

**Critère de sortie :** Fil avec des découvertes revues (ou consignation qu'aucune n'est passée) ; 6e jeu croisable dans la même ingestion.

---

### Phase 8 — Semaine 8 : qualité de l'IA, sécurité et performance

**Objectif :** Garantir la qualité des réponses, la sécurité et la rapidité.

**Tâches :**
- `npm test` (sans LLM) dans la CI à chaque push
- `npm run eval` : cible de 90 % sur le triage et le choix d'outil ; classer les modèles gratuits selon le résultat
- `npm run qa` : conversations complètes, y compris un utilisateur qui insiste sur une mauvaise question
- Tests négatifs avec du SQL malveillant synthétique (`COPY`, `ATTACH`, `read_csv('http...')`, `INSTALL`, instructions multiples) et tentatives de contourner l'approbation
- Mesurer les latences au regard des cibles du PRD ; accessibilité WCAG 2.2 AA

**Critère de sortie :** Cibles d'évaluation, de garde-fous et de latence atteintes ou écarts consignés.

---

### Phase 9 — Semaine 9 : automatisation de bout en bout et documentation

**Objectif :** Un système qui tourne seul et un dépôt qui s'explique de lui-même.

**Tâches :**
- Étape dans le `daily_pipeline.yml` de `toronto-infrastructure-lakehouse` qui envoie un `repository_dispatch` (jeton à portée minimale)
- Suivre 7 jours d'ingestion et de découvertes sans échec
- `docs/como-adicionar-um-dataset.md` (manifeste pas à pas)
- `docs/analista.md` (flux, critères, niveaux de confiance, exemples de questions refusées)
- README final, ADR (base, axes communs, modèle d'outils, Analyste), diagramme

**Critère de sortie :** 7 jours sans échec ; documentation complète.

---

### Phase 10 — Semaine 10 : démonstration et lancement public

**Objectif :** Projet prêt pour un usage et une lecture publics.

**Tâches :**
- Vidéo de 3 min montrant : une mauvaise question reformulée ; une étude avec plan, aperçu, approbation et résultat revu ; une découverte du fil ; la fiche d'une rue ; le 6e jeu ajouté par manifeste
- GIF de démonstration dans le README
- Dépôt public, avec le README et le README_HOW_IT_WORKS revus

**Critère de sortie :** Projet terminé, documenté et public.

---

## Volet interface : table d'étude

Proposition complète dans [`docs/proposta-mesa-de-estudo.md`](docs/proposta-mesa-de-estudo.md) (en portugais). Le centre de l'écran devient une étude avec jusqu'à 5 sources, un périmètre commun (région et période), un panneau à onglets (carte, artefacts, carnet) et un catalogue filtrable des 557 jeux. Ce volet avance en parallèle des phases de l'Analyste et ne modifie ni la base ni les règles de langage.

| Phase | Livraison | État |
| :--- | :--- | :--- |
| **M1** | Périmètre commun appliqué aux outils et dans l'URL ; carnet avec épinglage et export ; thème sombre par défaut avec bascule | terminée (b728a5a) : périmètre dans `lib/chat/recorte.ts`, carnet dans `lib/notebook.ts` et `components/study/` |
| **M2** | Emplacements pour 5 sources au plus ; outils et prompt restreints à la sélection ; fiche de la source ; sources suggérées par la question | terminée (138871a) : sélection dans `lib/chat/fontes.ts` et `GET /api/fontes` ; termes de suggestion dans le champ `keywords` des manifestes |
| **M3** | Carte de l'étude avec couches ; artefacts manipulables via `/api/query` | terminée (df4c8a1) : panneau à onglets (Carte, Artefacts, Carnet) ; couches par *ward* sur la période du périmètre (`/api/estudo/camadas`), un clic sur la carte ou le tableau restreint la région ; artefacts conservés dans le navigateur, modifiés sans le modèle, qui suivent le périmètre et épinglent des instantanés dans le carnet |
| **M4** | Catalogue complet avec métadonnées quotidiennes, filtres, lentilles et file d'inclusion | terminée (c04d6f7) : routine quotidienne `catalogo.yml` qui écrit `public/catalogo.json` (557 jeux, 71 prêts à croiser, 290 Ko) et ne commite qu'en cas de changement ; recherche en portugais, lentilles, facettes avec comptage, étiquettes amovibles et conseil en cas de résultat vide ; la fiche distingue la mise à jour du portail de la période couverte ; demandes d'inclusion dans le Blob privé (`/api/pedidos`, jeu et heure seulement) |
| **M5** | Étude exportable ; base en un fichier par jeu, ouvert selon la sélection | terminée : données (ba7858c), 119 sources de la couche Study chargées à la demande comme vues, voir [ADR-002](docs/adr/002-fontes-study-sob-demanda.md) ; export du carnet en rapport HTML autonome, prêt à imprimer en PDF (A4, couverture, sommaire, graphiques simples, en-tête de tableau répété, réserves et requête facultative). Le lien signé a été abandonné le 13/12/2026 par décision de l'utilisateur : l'export couvre le partage sans stocker d'études sur le serveur |

**Exploration des données brutes, onglet Données (décidé le 13/12/2026).** Les enregistrements des sources de l'étude dans une grille en lecture seule. L'utilisateur n'écrit jamais de SQL : un filtre avancé (conditions par type de colonne, en groupes ET/OU) modifie une fiche, et le serveur construit la requête dans la base verrouillée, avec les valeurs en paramètres. Les textes longs sont tronqués dans la grille ; le CSV contient le texte complet.

| Étape | Livraison | État |
| :--- | :--- | :--- |
| **D1** | Grille avec colonnes choisies et réordonnées, filtre avancé (jusqu'à 3 niveaux de groupe et 30 conditions), tri sur 3 colonnes au plus, pages de 100, périmètre de la barre supérieure par les axes communs, CSV jusqu'à 10 000 lignes, requête générée visible ; « i » de la source et de chaque colonne avec dictionnaire et profil sous le filtre (taux de remplissage, valeurs distinctes, quartiles, histogramme, valeurs les plus fréquentes cliquables) | terminée (678ccca) : `lib/queries/tabela.ts`, `POST /api/tabela`, `components/study/Tabela.tsx` ; tests de base sur toutes les sources organisées et une source Study (des centaines de requêtes en 7 s dans la CI) |
| **D2** | Descriptions des colonnes des sources automatiques à partir du dictionnaire du portail (routine quotidienne du catalogue) ; mise en forme conditionnelle (échelle, barre, surlignage par règle, avec les bornes de la colonne entière) ; fiche de l'enregistrement avec « voir sur la carte » ; comptage par colonne comme artefact ; épingler la vue dans le carnet | terminée (fff49c5) : `public/dicionario.json` avec des notes pour 90 des 127 sources automatiques (2 529 colonnes), affichées comme notes du portail non revues ; mise en forme dans `lib/study/formatacao.ts` (échelle, barre à partir de zéro, divergente, surlignage) ; fiche de l'enregistrement avec carte et périmètre du *ward* ; comptage par colonne seulement quand la requête structurée reproduit le même filtre (conditions en ET) |
| **D3** | Assistant qui remplit le filtre avancé, en portugais, anglais et français (le modèle renvoie la fiche, l'utilisateur revoit les conditions avant de l'appliquer) | terminée (13/12/2026) : zone « Décrire le filtre » dans le filtre avancé, `POST /api/tabela/assistente`, prompt et validation dans `lib/queries/filtro_assistente.ts`. Le modèle ne voit que les noms, types, descriptions et valeurs connues des colonnes, jamais d'enregistrements ni de SQL ; chaque condition et tri passe par la validation de la fiche, ce qui ne se valide pas est écarté et listé ; le tri suggéré ne vaut qu'à l'application. Compte dans le quota quotidien de questions |

**Accès hybride aux données (décidé le 12/12/2026).** L'application n'interroge pas le catalogue de la ville à chaque question : croisements, normalisation, agrégations et Analyste restent dans la base verrouillée, générée à partir du lakehouse sur Hugging Face. Du catalogue direct (API publique CKAN) ne viennent que (1) les métadonnées des 557 jeux, lues une fois par jour par une routine GitHub Actions et écrites dans un JSON statique (phase M4), et (2) des lectures descriptives des jeux pas encore ingérés (comptage, échantillon pour la fiche), faites en code hors de la base, avec cache et limite de lignes. Raisons : l'API ne croise pas les sources ni ne calcule les axes communs, ne garantit pas le retrait des données personnelles, dépend de la disponibilité du site et rendrait le résultat irreproductible ; la base locale répond en millisecondes et le coût reste nul.

**Données d'étude dans le lakehouse, chargées à la demande (décidé et déployé le 12/12/2026, lakehouse et application).** Toutes les données d'étude se trouvent dans le lakehouse Hugging Face. L'application conserve la base organisée dans un fichier DuckDB versionné (aujourd'hui dans un jeu de données public Hugging Face ; voir ADR-001, A3) (5 sources, dictionnaire revu, tests de données) et charge à la demande les sources de la couche Study choisies dans l'étude, comme vues sur les fichiers téléchargés sur le disque de la fonction, verrouillées avant tout SQL de l'IA ([ADR-002](docs/adr/002-fontes-study-sob-demanda.md)). Mesure sur Vercel (iad1) : 5 fichiers totalisant 344 Mo en 2,6 s avec environ 200 Mo de mémoire ; tables en mémoire ou fichier dans `/tmp` ne tiennent pas dans le pire cas. État du lakehouse (`toronto-infrastructure-lakehouse`, PR 1 à 12, vérifié le 12/12/2026) :

- **Catalogue :** de 57 à 127 entrées (70 nouvelles, entre jeux et fichiers par période ou par couche), retenues parce qu'actives, avec au moins 1 000 lignes et un axe de croisement vérifié colonne par colonne. Comprend l'eau, les réseaux routier, cyclable et piéton, la sécurité routière, le mobilier urbain, les retards de la TTC, les équipements, la sécurité publique, les inspections, SolarTO, les limites de lots, le zonage (10 couches), les profils de quartier (4 recensements), l'application des règlements municipaux et les interventions des pompiers (12 périodes). Taille publiée : Silver 738 Mo (127 fichiers), instantanés et Gold 51 Mo, couche Study 841 Mo (128 fichiers).
- **Mise à jour :** le pipeline existant tourne trois fois par jour (03:47, 12:47 et 21:17 UTC) et ne retraite que ce qui a changé à la source (empreinte) ; chaque jeu a un intervalle de vérification fixé par la fréquence déclarée. Usage d'Actions : environ 3 minutes par exécution complète, bien en deçà des 2 000 minutes mensuelles gratuites.
- **Couche Study (enrichissement automatique) :** nouvelle étape du pipeline qui génère `study/<jeu>.parquet` et `study/manifest.json` pour les jeux modifiés. Elle ajoute lat/lon, H3 rés. 9, *ward* (25 *wards*, d'après l'adresse officielle la plus fréquente dans la cellule ou la colonne de la source, en écartant les numéros de l'ancien découpage à 44 *wards*) et période (mois ou année de la colonne de date, y compris les dates en texte). Elle retire contacts et identification des personnes, que la couche Silver conserve par décision du mainteneur. Tests avant publication : coordonnées dans Toronto, *ward* entre 01 et 25, aucune colonne personnelle.
- **Géocodage textuel, uniquement avec les références officielles du lakehouse :** adresse (numéro et rue normalisés contre `address_points`), identifiant d'adresse ou d'intersection (`geo_id`), nom de lieu officiel (stations de la TTC, avec alias), intersection (« RUE A AND RUE B », seulement quand la paire désigne un lieu unique) et coordonnées MTM converties. Couverture : Committee of Adjustment 91 à 98 %, demandes d'aménagement 99 %, application des règlements 96 à 98 %, permis 87 à 91 %, licences commerciales 73 %, retards de la TTC 65 à 82 %.
- **Limites connues :** interventions des pompiers depuis 2018 avec 37 à 47 % de coordonnées dans la source même ; boucles de retournement et garages de la TTC sans référence officielle ; jeux d'inventaire sans date d'occurrence (46 sur 127, utiles comme portrait actuel) ; plages et climat avec *ward* dans environ 40 % des cas (points au bord du lac) ; 13 jeux sans aucune localisation, qui ne se croisent que par le temps (dont `building_violations`, `wys_stationary_monthly`, `capital_projects` et `development_charge_revenues`) ; `building_violations` avec des dates depuis 1970-12, probablement une date vide lue comme 1970, à traiter avec un test de plage de dates.
- **Dans l'application (M5, terminée le 12/12/2026) :** `study/manifest.json` est le manifeste des sources automatiques (validé : nom en `[a-z0-9_]`, fichier `study/<nom>.parquet`) ; les manifestes de l'application continuent de régir les 5 sources organisées. *Ward* des sources organisées comparé à la couche Study : 96,2 % (permis) à 100 % (ponts) identiques, sans raison de changer de méthode. Sans sources choisies, le chat n'utilise que les sources organisées ; le sélecteur offre recherche et groupes. En suspens : sources automatiques sans dictionnaire de colonnes revu ; métrique unique (`registros`) ; les lignes (rues, trottoirs, réseaux) entrent comme points, sans les cellules traversées.

---

## Exigence : langues (décidé le 13/12/2026)

Le portugais du Brésil reste la langue par défaut jusqu'à nouvelle décision. Les données étant canadiennes, le site doit aussi fonctionner entièrement en anglais et en français, les langues officielles du Canada. « Entièrement » signifie :

- Interface : textes, libellés, avis, messages d'erreur et aide.
- Réponses de l'IA, triage, plan et revue critique dans la langue choisie. La règle qui interdit le langage causal vaut dans les trois langues, avec les niveaux Descriptif, Association faible et Association cohérente traduits.
- Catalogue : titres et descriptions des sources et dictionnaire des colonnes. Le portail documente déjà en anglais ; le français et le portugais exigent une traduction revue, signalée comme telle.
- Formats : nombres, dates et monnaie selon la langue (pt-BR, en-CA, fr-CA).
- Rapport exporté, CSV et carnet.
- Évaluation : les questions de `eval/` aussi en anglais et en français.

### L1 : socle linguistique (terminé le 13/12/2026)

- Routes : `/` en portugais, `/en` et `/fr` ; `/pt` redirige vers `/` ; tout autre préfixe renvoie 404. Sélecteur de langue en haut, qui conserve le périmètre et les sources de l'URL.
- Dictionnaire dans `lib/i18n/` avec le texte portugais comme clé (`t("...")`, `tr(lang, "...")`, `m("...")` pour les textes stockés dans des constantes). Anglais et français du Canada, 719 clés chacun.
- Test `tests/i18n.test.ts` (dans `npm run test:unit`) : chaque clé du code a une traduction dans les deux langues, avec les mêmes variables, et aucune clé n'est en trop.
- Interface entièrement traduite : chat, panneau de l'étude (carte, données, artefacts, carnet), catalogue, cartes des outils, filtre avancé, mise en forme conditionnelle, fiche de l'enregistrement.
- Formats de nombre et de date par langue (pt-BR, en-CA, fr-CA), y compris le rapport HTML et le Markdown du carnet.
- Messages d'erreur des routes `/api/*` dans la langue de la page (en-tête `x-lang` ou chemin du Referer).
- Chat : le modèle répond dans la langue de la page, avec les niveaux de preuve traduits et la même interdiction du langage causal. Réponses fixes (salutation, hors sujet, suggestions initiales) traduites. Le filtre de périmètre reconnaît les termes et salutations en anglais et en français.

### L2 : textes du serveur, catalogue, recherche et évaluation (terminé le 13/12/2026)

- Outils et Analyste reçoivent la langue de la page (`buildTools(catalog, lang)`, `evaluateTriage(..., lang)`, `buildPlan(..., lang)`, `runStudy(..., { lang })`, `buildSpecQuery(..., { lang })`, `suggestNext(..., lang)`) : réserves, détails et résumé du triage, fiche « Voici ce que j'ai compris », exigences, plan (méthode, unité, échantillon, corrections, risques), règles de présentation, réserves et avertissements de l'étude, libellés et traitements de la requête structurée et suggestions d'étape suivante sortent en anglais ou en français. Ce qui ne va qu'au modèle (descriptions des outils, instruction `next`) reste en portugais.
- Les erreurs montrées à l'utilisateur étendent `I18nError` (`TableError`, `SpecError`, `PlanError`, `StudyError`, `CatalogError`) : `message` en portugais pour le modèle et les journaux, `in(lang)` dans la route.
- Catalogue : bloc `i18n` (en, fr) dans les manifestes, validé par `catalog/schema.json` et par `ingestion/catalog.py` (mêmes colonnes, valeurs et nombre de réserves) ; titres des concepts dans `catalog/concepts.yml` (colonne `i18n` dans `catalog_concepts`). `localizeCatalog(catalog, lang)` applique les traductions ; les sources de la couche Study reçoivent des textes générés dans les trois langues. Les nouveaux textes n'atteignent la production qu'après la régénération de la base (workflow d'ingestion) ; d'ici là, le catalogue apparaît en portugais.
- Recherche : les termes de suggestion de sources cumulent les `keywords` des trois langues ; la recherche du catalogue du portail comprend les synonymes français et les pluriels anglais.
- Détection des questions causales, de prévision et d'association (filet de sécurité du triage) en anglais et en français.
- Évaluation : `eval/questions.en.yml` et `eval/questions.fr.yml` (les mêmes 34 questions et verdicts) ; `npm run eval -- --lang en|fr`.

Reste ouvert :

- Les titres des sources automatiques de la couche Study viennent du manifeste du lakehouse, en portugais seulement. Les traduire exige des titres anglais et français dans le manifeste publié par `toronto-infrastructure-lakehouse`.
- Le catalogue du portail (`public/catalogo.json`, 557 éléments) reste en anglais, la langue de la source, dans les trois versions.

Tout nouveau code doit faire passer chaque texte d'interface par le dictionnaire et chaque nombre ou date par les formateurs de la langue.

## Prochaines étapes après la v1 (v1.1)

- `forecast` et `explain_change`
- Modules Permit Audit et Bridge Preservation sur le même noyau
- Limites des quartiers et des *wards* publiées dans le lakehouse (exploration par quartier)
- Nouveaux jeux par manifeste : circulation, climat, infractions, projets d'aménagement, Committee of Adjustment
- Quotas persistants du chat sur Upstash Redis (plan gratuit) : quota quotidien par session et par IP partagé entre les instances, à la place du comptage en mémoire de `lib/chat/budget.ts` (voir `docs/estudo-jornada-custo-guardrails.md`, section 9 ; exige un ADR, car c'est un nouveau service externe)

---

## Risques du calendrier

| Risque | Probabilité | Impact | Atténuation |
| :--- | :--- | :--- | :--- |
| H3 et génération générique d'événements plus laborieux que prévu | Moyenne | Élevé | Commencer par les 2 jeux du Dig-Once ; généraliser ensuite |
| Triage avec modèles gratuits sous la cible | Moyenne | Élevé | Les règles déterministes font l'essentiel ; élargir `eval` ; changer de modèle |
| La rigueur statistique retarde les livraisons visibles | Moyenne | Moyen | Les phases 4–6 livrent des composants utilisables chaque semaine |
| L'option A de la base ne tient pas sur Vercel | Moyenne | Moyen | MotherDuck avec le même SQL |
| Modèles gratuits instables | Élevée | Moyen | Repli automatique ; `eval` réexécuté |

---

## Critères d'achèvement

1. Ingestion et découvertes tournent seules, déclenchées par le lakehouse, depuis 7 jours sans échec.
2. Le noyau (catalogue, événements, signaux, normalisateurs) couvre les 5 jeux et un 6e ajouté par manifeste seulement.
3. L'Analyste exécute le flux complet (triage, plan, aperçu, approbation, exécution, revue, présentation) et atteint ≥ 90 % à l'évaluation du triage.
4. Le fil de découvertes, la fiche de territoire et le module Dig-Once fonctionnent.
5. Les garde-fous de sécurité et d'approbation sont couverts par des tests.
6. L'application est sur Vercel ; la documentation explique comment ajouter un jeu de données.
7. Le dépôt est public, avec la documentation du fonctionnement.
