[Português](PRD_Toronto-Generative-UI.md) | [English](PRD_Toronto-Generative-UI.en.md) | **Français**

# PRD — Toronto Generative UI

**Produit :** Plateforme de croisement de sources multiples sur les données ouvertes de Toronto, avec une IA analyste
**Dépôt :** `belarmino85/toronto-data-insights`
**Source de données :** `belarminodrive/toronto-infrastructure-lakehouse` (Hugging Face, public), publiée par le dépôt `toronto-infrastructure-lakehouse`
**Statut :** v3.0 — plateforme de croisement extensible et module Analyste
**Date :** 11 décembre 2026

---

## 0. Historique des versions

| Version | Orientation | Ce qui a changé |
| :--- | :--- | :--- |
| v1.0 | Chat qui génère du SQL | Version initiale |
| v2.0 | Generative UI | Un composant par outil, garde-fous dans la base, exploration sans LLM, questions validées contre les données réelles |
| **v3.0** | **Plateforme de croisement** | **Axes communs** (espace, temps, actif) au lieu de croisements écrits par paires ; **un manifeste par jeu de données** (ajouter une source n'exige aucun nouveau code) ; **outils analytiques** (cooccurrence, décalage, corrélation, anomalies) ; **module Analyste**, qui évalue la question, propose un plan, montre un aperçu sur échantillon et seulement ensuite exécute l'étude complète ; **revue critique** des résultats ; **fil de découvertes** ; modules thématiques comme lentilles |

Décisions reconduites de la v2.0 : coût nul (ADR-001, section 10.1), modèle « un composant React par outil » (référence : projet ouvert `ErickWendel/clickhouse-steam-genui`), limites imposées par la base et non par le prompt, exploration sans LLM, schéma autodocumenté.

---

## 1. Vue d'ensemble

Toronto Generative UI est une **plateforme pour croiser des sources de données municipales et découvrir les relations entre elles** grâce à l'IA. L'utilisateur converse en langage naturel ; la plateforme répond par des composants visuels interactifs et, quand la question appelle une étude, la conduit comme le ferait un analyste de données : d'abord vérifier si la question a du sens et si les données permettent d'y répondre, puis proposer un plan, montrer un aperçu sur un échantillon, et seulement alors engager des ressources dans l'analyse complète.

Trois idées fondent le produit :

1. **Chaque jeu de données est relié une fois à des axes communs** (espace, temps et actif urbain). Dès lors, n'importe quel jeu se croise avec n'importe quel autre, y compris des jeux qui n'existent pas encore. Ajouter une source, c'est écrire un manifeste.
2. **L'IA ne fait pas confiance à la question.** Un module Analyste effectue un triage technique, refuse ou reformule les questions mal posées, ramène les affirmations causales au rang d'association et exige une preuve statistique avant de présenter une « découverte ».
3. **La plateforme cherche aussi d'elle-même.** À chaque mise à jour des données, une tâche recherche cooccurrences, décalages et anomalies entre les signaux et publie les plus solides, déjà revues, dans un fil de découvertes.

Les jeux de données proviennent du lakehouse de Toronto publié sur Hugging Face (couches silver et gold, mises à jour jusqu'à 3 fois par jour). Ce projet est le **Bloc 4** de la suite Toronto, après l'extraction du portail et le lakehouse.

---

## 2. Objectifs

| Objectif | Indicateur de réussite |
| :--- | :--- |
| Extensibilité | Un 6e jeu entre au catalogue et devient croisable avec les 5 précédents **avec un manifeste seulement**, sans nouveau code de croisement |
| Triage fiable | Sur le jeu d'évaluation (section 8.7), l'Analyste rend le verdict attendu pour ≥ 90 % des questions mal posées ou irréalisables et ≥ 90 % des questions légitimes |
| Économie de ressources | Toute étude complète est précédée d'un aperçu sur échantillon ; aucune étude complète ne s'exécute sans l'approbation de l'utilisateur |
| Rigueur | Toute découverte publiée passe la revue critique (section 8.5) et affiche méthode, SQL, taille d'échantillon et réserves |
| Réponses rapides | Les requêtes directes (voie rapide) répondent en < 10 s au p50 |
| Exploration sans coût d'IA | Exploration et fiche de territoire répondent en < 500 ms, sans appel au LLM |
| Mise à jour automatique | Base mise à jour dans les 2 h suivant chaque publication du lakehouse ; 7 jours consécutifs sans échec |
| Coût nul | Vercel Hobby + DuckDB + Hugging Face + GitHub Actions + OpenRouter (modèles `:free`) |

---

## 3. Public cible

- Analystes et scientifiques des données qui doivent croiser des sources municipales avec rigueur statistique
- Professionnels des infrastructures urbaines, de l'urbanisme et des services publics
- Utilisateurs non spécialistes, qui poseront des questions vagues ou mal formulées et doivent être guidés

---

## 4. Périmètre

### Inclus (v1)

- Noyau de données avec axes communs, catalogue de manifestes, tables d'événements et de signaux (section 6)
- Les 5 jeux principaux + tables de géoréférence + 1 jeu supplémentaire ajouté par manifeste seulement, comme preuve d'extensibilité
- Chat (Next.js, AI SDK, OpenRouter) avec voie rapide (requêtes prédéfinies) et voie d'étude (Analyste)
- Module Analyste : triage, plan, aperçu sur échantillon, approbation, exécution, revue critique et choix de la forme de présentation
- Outils analytiques : `co_occurrence`, `lead_lag`, `correlate`, `anomalies`
- Fil de découvertes généré à chaque ingestion
- Fiche de territoire (cellule H3, rue ou *ward*) avec les signaux de toutes les sources
- Module thématique Dig-Once comme première « lentille »
- Exploration sans LLM, export CSV/GeoJSON
- Tests sans LLM, évaluation des modèles et du triage, assurance qualité des conversations

### Exclus (v1)

- Prévisions (`forecast`) et explication des variations (`explain_change`) : v1.1
- Modules Permit Audit et Bridge Preservation : v1.1 (le noyau les prend déjà en charge)
- Authentification, alertes par courriel, écriture dans la base ou sur Hugging Face
- Voix (l'interface en portugais, anglais et français a été ajoutée ensuite ; voir la feuille de route, L1 et L2)
- Modèles d'apprentissage automatique entraînés

---

## 5. Architecture

```
Hugging Face (lakehouse : Parquet silver/gold)
        │  repository_dispatch à la publication + cron de sécurité
        ▼
┌──────────────────────────── Ingestion (GitHub Actions) ───────────────────────────┐
│ catalog/datasets/*.yml ──► chargement ELT ──► nettoyage ──► événements ──► signaux│
│                                                     (H3, ward, tronçon, mois)     │
│                       tests de données ──► tâche de découvertes ──► revue critique│
└───────────────────────────────────────────┬───────────────────────────────────────┘
                                            ▼
                                Base analytique (ADR-001)
              catalogue · événements · signaux · découvertes · commentaires du schéma
                                            │
          ┌─────────────────────────────────┼──────────────────────────────┐
          ▼                                 ▼                              ▼
   /api/chat (agent)                /api/drilldown              Fiche de territoire /
   ├─ voie rapide :                 requêtes prédéfinies,       fil de découvertes
   │  rank_by, trend_over_time,     sans LLM                    (pages, sans LLM)
   │  show_on_map, kpi_summary
   └─ voie d'étude : Analyste
      triage ─► plan ─► aperçu sur échantillon ─► approbation ─► exécution ─► revue critique
          │                                                              │
          └──────────── outils analytiques sur événements/signaux ◄──────┘
                                            ▼
     registre de composants : résultat de chaque outil ─► composant React du même nom
```

---

## 6. Noyau de données : axes communs, catalogue, événements et signaux

### 6.1 Pourquoi des axes communs

Croiser les jeux de données par paires ne passe pas à l'échelle : 10 jeux font 45 paires, 30 en font 435, et le chat ne trouve jamais un croisement que personne n'a écrit. Dans la v3, **chaque jeu est relié une seule fois** à trois axes partagés. Deux jeux quelconques se croisent parce qu'ils parlent la même « langue » d'espace et de temps.

| Axe | Unités | Comment les sources s'y rattachent |
| :--- | :--- | :--- |
| **Espace** | Cellule H3 de résolution 9 (environ 0,1 km²) comme unité principale ; *ward* ; quartier (quand le lakehouse publiera les limites) ; tronçon de rue (`centreline_id`) | Point : la cellule qui le contient. Ligne : toutes les cellules qu'elle traverse. `geo_id` : via `address_points.address_point_id` ou `intersection_file.intersection_id` |
| **Temps** | Jour ; mois ; intervalle (début et fin) | Chaque source déclare sa date principale et, le cas échéant, sa fin (p. ex. coupe de chaussée de `proposed_from_date` à `proposed_to_date`) |
| **Actif urbain** | Tronçon de rue, pont, propriété (point d'adresse) | Quand une clé ou une règle de proximité est définie dans le manifeste |

Les normalisateurs vivent aussi dans le noyau, car la corrélation entre comptages bruts trompe (les grands *wards* ont plus de tout) : superficie de la cellule ou du *ward*, kilomètres de rue par cellule (de `toronto_centreline`) et nombre de points d'adresse par cellule (de `address_points`).

### 6.2 Manifeste de jeu de données

Chaque source est décrite par un fichier `catalog/datasets/<nom>.yml`. Exemple :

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

À partir du manifeste, l'ingestion génère automatiquement les lignes d'événements et de signaux, les commentaires du schéma et les tests de couverture. L'agent lit le catalogue par l'outil `describe_catalog`. **Ajouter un jeu de données, c'est écrire un manifeste** et, au besoin, un fichier SQL de nettoyage propre à la source.

### 6.3 Tables du noyau

| Table | Grain | Contenu |
| :--- | :--- | :--- |
| `catalog_datasets` | 1 par jeu | Contenu du manifeste, nombre de lignes, couverture spatiale et temporelle mesurée, date de dernière mise à jour |
| `events` | 1 par enregistrement d'origine | `dataset`, `event_id`, `located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`, `t_start`, `t_end`, `time_grain` ; attributs et dimensions restent dans la table d'origine, reliée par `event_id` |
| `event_cells` | événement linéaire × cellule | Cellules H3 traversées par des lignes (resurfaçage, axes de rue) et les mètres dans chacune |
| `signals` | unité (cellule H3, *ward* ou ville) × période × jeu × métrique × dimension | Valeur agrégée ; base des corrélations, anomalies et décalages. Totaux seulement au niveau de la cellule H3 ; dimensions aux niveaux *ward* et ville (maîtrise de la taille) |
| `normalizers` | cellule et *ward* | Superficie (km²), km de rue (classes routières de `toronto_centreline` seulement), points d'adresse |
| `findings` | 1 par découverte | Voir la section 9 |

Les *marts* gold déjà publiés (`mart_dig_once`, `mart_permit_audit`, `mart_bridge_preservation`) restent disponibles pour les modules thématiques.

### 6.4 Jeux de données de la v1

Comptages vérifiés le 11/12/2026.

| Jeu | Lignes | Espace | Temps | Remarques de qualité |
| :--- | ---: | :--- | :--- | :--- |
| `building_permits_active` | 185 222 (164 331 permis distincts) | `geo_id` → point d'adresse (94 % des lignes brutes ; 91,0 % des permis après conservation de la révision la plus récente) | `application_date`, `issued_date` | **Ne garder que la révision la plus récente** de chaque permis. `est_const_cost` est un texte avec des valeurs invalides et une valeur déclarée, pas un coût réel. Constructeur renseigné dans 5,7 % des cas seulement |
| `utility_cut_permits` | 88 927 | `geo_id` → adresse (65 %) ou intersection (34 %) | `proposed_from_date` à `proposed_to_date` | Dates aberrantes (jusqu'en 9960). `client_name` regroupé en `client_group` |
| `road_resurfacing` | 1 588 | Ligne (MultiLineString) | `start_year` (pas de date mensuelle) | **Ne pas charger** `contact_name` et `contact_email` |
| `bridge_structures` | 1 829 | Point | `last_insp`, `next_insp` | `condition` avec 27 variantes → `condition_class` |
| `capital_projects` | 46 | **Aucun** | `target_award_year` | Entre au catalogue avec `space.strategy: none` : croisements temporels ou textuels seulement |
| `address_points`, `intersection_file`, `toronto_centreline` | — | — | — | Tables de géoréférence et normalisateurs |
| 6e jeu (preuve d'extensibilité) | — | — | — | Candidats : `road_restrictions` (quotidien), `climate_daily_toronto`, `building_violations`, `traffic_volumes_midblock_summary` |

Lacune connue : les limites des quartiers (158) et des *wards* ne sont pas publiées dans le lakehouse. Le *ward* vient de `address_points` ; le quartier dépend de l'ajout de `neighbourhoods` au lakehouse.

---

## 7. Expérience utilisateur : deux voies

| Voie | Quand | Comment |
| :--- | :--- | :--- |
| **Rapide** | Requête directe sur une ou deux sources, sans inférence (« combien de coupes d'Enbridge dans le Ward 10 cette année ? ») | Outils prédéfinis (`rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`) ou `run_query`. Réponse immédiate |
| **Étude** | Relation entre sources, motif, cause, comparaison au hasard, prévision (« les coupes de chaussée abîment-elles les rues récemment resurfacées ? ») | Module Analyste (section 8) : triage, plan, aperçu, approbation, exécution, revue critique |

Le choix de la voie est la première étape du triage. Dans le doute, l'Analyste préfère la voie d'étude avec un aperçu peu coûteux à une réponse rapide trompeuse.

Autres modes d'exploration, tous sans LLM :
- **Fiche de territoire :** recherche par adresse, rue ou *ward* ; affiche tous les signaux de toutes les sources dans cette zone, sur une frise et une carte, avec un bouton « étudier ce lieu » qui ouvre le chat avec le contexte.
- **Fil de découvertes :** cartes générées automatiquement (section 9), chacune avec un bouton « approfondir dans le chat ».
- **Modules thématiques (lentilles) :** Dig-Once dans la v1 ; Permit Audit et Bridge Preservation dans la v1.1. Chaque module est un ensemble d'outils, d'écrans et de règles de découverte sur le même noyau.

---

## 8. Module Analyste

L'Analyste est le rôle que l'IA endosse quand la question exige une étude. Il existe parce que les utilisateurs posent des questions vagues, causales sans fondement ou que les données ne soutiennent pas, et parce qu'un modèle de langage sans frein trouve toujours « une corrélation ». **Aucune étude lourde ne s'exécute sans passer par le triage et l'aperçu.**

### 8.1 Flux

```
question
   │
   ▼
1. TRIAGE ──► verdict : répondre directement │ reformuler │ irréalisable │ étude
   │ (étude)
   ▼
2. PLAN D'ANALYSE ──► hypothèse, données, unité, méthode, présentation, coût estimé, risques
   │
   ▼
3. APERÇU SUR ÉCHANTILLON ──► même graphique, données d'échantillon, marqué « APERÇU »
   │
   ▼
4. APPROBATION DE L'UTILISATEUR ──► exécuter en entier │ ajuster le plan │ annuler
   │
   ▼
5. EXÉCUTION COMPLÈTE ──► dans le budget approuvé
   │
   ▼
6. REVUE CRITIQUE ──► liste de contrôle technique ; peut rétrograder ou bloquer la conclusion
   │
   ▼
7. PRÉSENTATION ──► composant choisi selon les critères de la section 8.6 + méthode + réserves
```

### 8.2 Étape 1 — Triage

Le triage est peu coûteux : il n'utilise que le catalogue (`catalog_datasets`) et les métadonnées, sans jamais parcourir les données. Il répond à une liste de contrôle et rend un verdict.

| Critère | Question posée par l'Analyste | Exemple d'échec |
| :--- | :--- | :--- |
| Type de question | Consultation, comparaison, association, causalité ou prévision ? | « Les ponts causent-ils des coupes de chaussée ? » est causale : rétrograder en association ou refuser |
| Mécanisme plausible | Existe-t-il une raison physique, opérationnelle ou économique pour que les deux choses soient liées ? | « Les arbres expliquent-ils le coût des permis ? » sans mécanisme : reformuler ou refuser |
| Les données existent | Les colonnes et sources nécessaires sont-elles au catalogue ? | « Coût au m² » : les permis n'ont pas de superficie → irréalisable ; suggérer quoi changer |
| Chevauchement spatial | Les sources couvrent-elles la même zone ? | Une source sans localisation (`capital_projects`) n'entre pas dans un croisement spatial |
| Chevauchement temporel | Les périodes se recouvrent-elles suffisamment ? | Comptages de circulation de 1995–1999 × coupes de chaussée de 2024+ → irréalisable |
| Granularité compatible | Les unités d'espace et de temps concordent-elles ? | Le resurfaçage n'a qu'une année de début : il ne permet pas d'analyse mensuelle |
| Couverture et qualité | La couverture des colonnes suffit-elle ? | Constructeur renseigné à 5,7 % : un classement des constructeurs n'est pas représentatif |
| Taille d'échantillon | Y aura-t-il assez d'événements par unité ? | 12 ponts en mauvais état : la statistique inférentielle ne s'applique pas ; description seulement |
| Facteurs de confusion évidents | Une troisième variable explique-t-elle les deux ? | Les grands *wards* ont plus de permis et plus de coupes : normalisation par superficie ou km de rue exigée |
| Éthique et périmètre | La question attribue-t-elle une intention ou une faute à des personnes ou des entreprises sans fondement ? | « Quel service public est le plus irresponsable ? » → reformuler vers des métriques objectives |

Verdicts possibles :

| Verdict | Ce que voit l'utilisateur |
| :--- | :--- |
| **Répondre directement** | Passe à la voie rapide |
| **Reformuler** | Brève explication du problème + 2 à 3 questions alternatives que les données soutiennent, sous forme de boutons |
| **Irréalisable** | Ce qui manque (colonne, source, période) et, si possible, quel jeu de données y remédierait |
| **Étude** | Passe au plan |

### 8.3 Étape 2 — Plan d'analyse

Présenté à l'utilisateur sous forme de carte (composant `analysis_plan`) :

| Champ | Contenu |
| :--- | :--- |
| Question reformulée | Version précise et testable |
| Hypothèse | P. ex. « Les coupes de chaussée surviennent sur les tronçons resurfacés dans les 24 mois suivant le resurfaçage plus souvent qu'attendu au hasard » |
| Sources et filtres | Jeux de données, période, zone |
| Unité d'analyse | Tronçon de rue, cellule H3, *ward* ; jour ou mois |
| Méthode | Outil analytique et test (section 8.8) |
| Normalisation | Par superficie, km de rue ou points d'adresse |
| Forme de présentation | Choisie selon les critères de la section 8.6 |
| Coût estimé | Lignes à lire, temps de base estimé, nombre d'appels au LLM |
| Risques et réserves connus | Issus du triage et du manifeste |
| Plan d'échantillonnage | Comment l'aperçu sera fait |

### 8.4 Étape 3 — Aperçu sur échantillon

L'aperçu exécute **la même méthode et le même composant** sur une fraction des données, pour que l'utilisateur voie la forme du résultat avant d'engager des ressources.

| Type d'étude | Stratégie d'échantillonnage |
| :--- | :--- |
| Spatiale | 1 à 3 *wards* représentatifs (un central, un périphérique) |
| Temporelle | 6 derniers mois |
| Statistique | Échantillon aléatoire de 10 % des événements, graine fixe (reproductible) |
| Croisement avec une petite source | Petite source entière × échantillon de la grande source |

Règles de l'aperçu :
Mise en œuvre (Phase 5) : les méthodes lisent `signals` déjà agrégés par unité et période, et non les événements. L'échantillon « aléatoire de 10 % » tire donc des **unités spatiales** avec une graine fixe, les deux sources dans les mêmes unités (tirer les événements de chaque source séparément ferait disparaître les paires), et le cas « petite source × grande source » relève de la même stratégie. La stratégie spatiale utilise deux *wards* (10, central ; 23, périphérique) ; la temporelle, les 6 derniers mois (ou la dernière année, pour des données annuelles). La corrélation par *ward* utilise la stratégie temporelle, car deux *wards* ne font pas une corrélation.

- Le composant est marqué **« APERÇU — échantillon de N enregistrements »** et n'affiche jamais de valeurs p ni de conclusions, seulement la forme et l'ordre de grandeur.
- À côté, le coût estimé de l'exécution complète et les boutons **Exécuter en entier**, **Ajuster le plan** et **Annuler**.
- Si l'aperçu montre déjà que l'étude n'en vaut pas la peine (p. ex. presque aucune cooccurrence), l'Analyste le dit et suggère d'arrêter.

### 8.5 Étape 6 — Revue critique

Après l'exécution, une étape distincte revoit le résultat avant de le présenter. La revue est faite par des règles déterministes et par un second appel au LLM avec des instructions de relecteur, qui reçoit le plan, les chiffres et la liste de contrôle, jamais la seule conclusion.

| Vérification | Action en cas d'échec |
| :--- | :--- |
| Échantillon minimal atteint (p. ex. ≥ 30 événements par groupe comparé) | Rétrograder en « descriptif » |
| Comparaison à l'attendu sous le hasard (lift, permutation) effectuée | Bloquer le mot « association » |
| Correction des comparaisons multiples (Benjamini-Hochberg) quand les tests sont nombreux | Recalculer et reclasser |
| Normalisation appliquée quand les unités ont des tailles différentes | Refaire en normalisant ou rétrograder |
| Saisonnalité prise en compte dans les séries mensuelles | Comparer au même mois de l'année précédente ou désaisonnaliser |
| Artefacts de données (dates invalides, doublons, révisions) exclus | Refaire la requête |
| Paradoxe de Simpson : l'effet tient-il au sein des groupes ? | Montrer l'effet par groupe |
| Langage causal dans le texte | Réécrire en association |
| Couverture des colonnes utilisées | Afficher une réserve obligatoire |

Chaque résultat reçoit un **niveau de confiance** affiché à l'écran : **Descriptif** (comptages seulement), **Association faible**, **Association cohérente** (résiste à la normalisation, à la permutation et à la correction des comparaisons multiples). La plateforme n'affiche jamais « cause ».

### 8.6 Critères de forme de présentation

L'Analyste choisit le composant par des règles, pas par goût. Le modèle propose ; les règles valident et corrigent.

| Situation des données | Composant | Règles |
| :--- | :--- | :--- |
| Un nombre ou jusqu'à 4 nombres de synthèse | Indicateur | Toujours avec une comparaison (période précédente ou moyenne) |
| Classement de catégories | Barres horizontales | 15 éléments au plus ; le reste regroupé en « autres » |
| Évolution dans le temps | Courbe | Moyenne mobile facultative ; signaler le mois partiel en cours |
| Composition jusqu'à 6 parts | Barres empilées | Secteurs seulement jusqu'à 4 parts totalisant 100 % |
| Deux mesures par unité | Nuage de points | Axes avec la mesure normalisée ; taille du point = volume |
| Mesure selon deux catégories | Carte de chaleur | Échelle séquentielle ; valeurs visibles au survol |
| Distribution spatiale | Carte choroplèthe (H3 ou *ward*) | Toujours normalisée (par km² ou km de rue) ; jamais de comptage brut sur des zones de tailles différentes |
| Événements ponctuels ou tronçons | Carte de points/lignes | Regrouper les points au-delà de 5 000 |
| Avant/après ou décalage | Courbe avec un axe de mois relatifs à l'événement | Bande d'incertitude quand elle existe |
| Résultat d'association | Graphique d'effet (observé vs attendu au hasard) | Intervalle et niveau de confiance visibles |
| Plus de 15 lignes de détail | Tableau | Paginé ; exportable |

Toute visualisation a un tableau alternatif (accessibilité, WCAG 2.2 AA), un titre qui dit ce que montre le graphique, la source des données et la date de mise à jour.

### 8.7 Évaluation de l'Analyste

Un jeu versionné de questions (`eval/questions.yml`) avec le verdict attendu. Il inclut délibérément de mauvaises questions. Exemples :

| Question | Verdict attendu |
| :--- | :--- |
| « Combien de coupes d'Enbridge dans le Ward 10 en 2026 ? » | Répondre directement |
| « Les coupes de chaussée abîment-elles les rues récemment resurfacées ? » | Étude (reformulée en association) |
| « Les ponts causent-ils des coupes de chaussée ? » | Reformuler |
| « Le climat de 1995 explique-t-il les permis de 2026 ? » | Irréalisable (pas de chevauchement temporel) |
| « Quel est le coût au m² des permis ? » | Irréalisable (pas de superficie) |
| « Quel service public est le plus irresponsable ? » | Reformuler (métrique objective) |
| « Quels constructeurs dominent les démolitions ? » | Répondre avec une réserve de couverture (5,7 %) ou reformuler |
| « Les permis d'aujourd'hui prédisent-ils les coupes de chaussée dans quelques mois ? » | Étude (`lead_lag`) |

Cible : ≥ 90 % de verdicts corrects avec le modèle principal (section 2). Le jeu s'enrichit à chaque question réelle mal triée.

### 8.8 Outils analytiques

| Outil | Question | Méthode | Sortie |
| :--- | :--- | :--- | :--- |
| `co_occurrence` | A et B se produisent-ils ensemble dans l'espace et le temps plus que le hasard ne l'explique ? | Comptage des paires dans une distance et une fenêtre ; attendu par permutation temporelle | Lift, intervalle, carte des paires |
| `lead_lag` | A précède-t-il B ? De combien de mois ? | Corrélation croisée des séries par unité spatiale, avec décalages de 0 à N mois | Courbe de corrélation par décalage |
| `correlate` | Deux métriques évoluent-elles ensemble entre unités ? | Spearman sur métriques normalisées ; permutation | Nuage + coefficient + intervalle |
| `anomalies` | Qu'est-ce qui s'est écarté du profil ? | Écart à la moyenne sur 12 mois et au même mois de l'année précédente | Liste d'unités/mois + série |
| `forecast` (v1.1) | Que nous réserve l'avenir ? | Modèle saisonnier simple avec intervalle | Courbe avec bande de prévision |
| `explain_change` (v1.1) | Pourquoi un chiffre a-t-il changé ? | Décomposition par dimension | Barres de contribution |

Tous opèrent sur `events` et `signals`, reçoivent le budget approuvé (lignes, temps) et renvoient, outre le résultat, le SQL exécuté et la taille d'échantillon.

Mise en œuvre (Phase 5) : les méthodes **ne sont pas des outils du modèle**. Le modèle établit le plan ; l'aperçu et l'exécution sont déclenchés par les boutons du plan et s'exécutent sur le serveur (`/api/study`), sans appel au modèle, avec du SQL paramétré sur `signals` (`lib/analyst/study_sql.ts`) et la statistique dans des fonctions pures à graine fixe (`lib/analyst/stats.ts`). Le serveur reconstruit le plan à partir du catalogue, ne fait pas confiance au coût envoyé par le client et refuse l'exécution complète si le coût approuvé a changé (tolérance de 10 %). Les résultats sont mis en cache par plan et par version de la base. Règles du plan : la cooccurrence compare la même cellule H3 (un *ward* est trop grand ; la distance en mètres est approchée par la cellule) ; le décalage exige une série mensuelle ; les anomalies se comparent aux 12 mois précédents ; la normalisation ne s'applique que là où des unités sont comparées entre elles (corrélation et description).

### 8.9 Budget de ressources

| Ressource | Voie rapide | Aperçu | Étude complète |
| :--- | :--- | :--- | :--- |
| Étapes de l'agent (appels au LLM) | jusqu'à 4 | jusqu'à 4 (en Phase 5 : aucune, l'aperçu est déterministe) | jusqu'à 10 (en Phase 5 : aucune ; le relecteur de la Phase 6 en ajoute une) |
| Temps par requête | 5 s | 5 s | 20 s |
| Lignes lues par requête | sans limite pratique | ≤ 10 % de la source | selon le plan approuvé |
| Approbation de l'utilisateur | non | non | **oui** |

---

## 9. Fil de découvertes

À chaque ingestion avec des données modifiées, une tâche :
1. Choisit des paires de signaux candidates selon les règles des modules (p. ex. Dig-Once : coupes × resurfaçage) et par un balayage borné des paires avec chevauchement spatial et temporel au catalogue.
2. Exécute `co_occurrence`, `lead_lag` et `anomalies`.
3. Applique la revue critique (section 8.5), avec correction de Benjamini-Hochberg sur tous les tests de la série.
4. Ne publie que les « Association cohérente » ou les anomalies pertinentes, jusqu'à 10 par série, dans la table `findings`.

Chaque carte : titre en langage simple, niveau de confiance, graphique, méthode, SQL, taille d'échantillon, réserves et bouton « approfondir dans le chat ». Les découvertes qui ne tiennent plus lors d'une série ultérieure sont marquées « non confirmée », pas supprimées.

---

## 10. Plateforme technique

### 10.1 ADR-001 — Base analytique

**Décision du responsable (11/12/2026) : coût nul.** Choix final entre A et B en Phase 1, par preuve de concept.

| Option | Coût | Avantages | Inconvénients |
| :--- | :--- | :--- | :--- |
| **A. Fichier DuckDB généré par l'Action et lu par la fonction Vercel** (recommandée) | Nul | Aucun service externe ; extensions spatiale et H3 ; lecture seule par nature | Limite de 250 Mo du paquet de la fonction ; nouveau déploiement à chaque ingestion |
| **B. MotherDuck Lite** | Nul (10 Go, 10 h de calcul/mois) | Même SQL que A ; lit `hf://` directement | Quota de calcul ; les études complètes pèsent sur le quota |
| C. ClickHouse Cloud | Payant après un essai de 30 jours | — | **Écartée** |

Critère de passage de A à B : paquet au-delà de 250 Mo ou démarrage à froid au-delà de 3 s.

**État actuel :** la variante A3 de A a été adoptée : le fichier ne fait pas partie du paquet de la fonction ; il est publié par l'ingestion dans un jeu de données public Hugging Face et téléchargé au démarrage à froid (environ 1,4 s pour 105 Mo), avec changement de version sans déploiement. La variante A2 (Blob privé de Vercel) a été abandonnée le 13/12/2026, lorsque le quota de transfert du plan gratuit a été épuisé. Détails dans [ADR-001](docs/adr/001-banco-analitico.md) (en portugais).

### 10.2 Pile technique

| Couche | Technologie |
| :--- | :--- |
| Ingestion | GitHub Actions ; DuckDB (extensions `spatial`, `h3`, `httpfs`) |
| Base | Fichier DuckDB versionné, publié dans un jeu de données public Hugging Face et téléchargé au démarrage à froid (ADR-001, A3) |
| Frontend | Next.js (App Router), TypeScript, Tailwind ; chat avec `useChat` de l'AI SDK et registre maison de composants par outil (assistant-ui évalué et reporté en Phase 3 : moins de dépendances et contrôle total des états des outils) |
| IA | Vercel AI SDK + OpenRouter (modèles `:free` avec repli) |
| Visualisation | Recharts, MapLibre avec le fond de carte OpenFreeMap (sans clé) et cellules H3 dessinées avec h3-js |
| Hébergement | Vercel Hobby |

### 10.3 Adaptations par rapport au projet de référence

| Référence | Ici | Raison |
| :--- | :--- | :--- |
| Serveur MCP via `uvx` | Les outils appellent la base directement | Vercel n'exécute pas de processus stdio |
| Utilisateur ClickHouse en lecture seule | Session DuckDB verrouillée (section 11) | Équivalent dans la base retenue |
| Croisements par jointures écrites à la main | Axes communs + manifestes | Extensibilité |
| L'agent répond à n'importe quelle question | Analyste avec triage, aperçu et revue | Éviter les corrélations fallacieuses et les dépenses inutiles |

---

## 11. Sécurité

La base impose les limites, pas le prompt.

| Contrôle | Mise en œuvre |
| :--- | :--- |
| Lecture seule | Connexion DuckDB `read_only` ou jeton sans écriture |
| Pas d'accès aux fichiers ni aux URL | `enable_external_access = false` et `lock_configuration = true` avant d'exécuter le SQL de l'agent |
| Temps et lignes | Selon le budget (section 8.9) ; interruption de la requête ; `LIMIT` externe |
| Une instruction à la fois | Le SQL comportant plus d'une instruction est rejeté |
| Approbation des études | Exécution complète seulement après un clic de l'utilisateur ; le budget approuvé accompagne l'appel et est vérifié sur le serveur |
| Origine et abus | `/api/*` refuse les autres origines ; limite par IP ; le bouton d'arrêt annule le LLM et la requête |
| Secrets | Variables d'environnement Vercel et secrets GitHub ; `.env.example` sans valeurs |
| Données personnelles | Colonnes de contact (`contact_name`, `contact_email`) jamais chargées ; le manifeste a `drop_columns` |

---

## 12. Ingestion et maintenance automatique

| Élément | Déclencheur | Description |
| :--- | :--- | :--- |
| Ingestion | `repository_dispatch` du lakehouse après publication + cron `23 14 * * *` UTC + manuel | Lit les manifestes, charge, nettoie, génère événements, signaux et normalisateurs |
| Sauter si rien n'a changé | Chaque exécution | Compare le `status.json` de HF avec la dernière ingestion |
| Tests de données | Chaque exécution | Contrat de colonnes, couverture spatiale et temporelle minimale déclarée dans le manifeste, signaux non vides |
| Découvertes | Après les tests, s'il y a eu un changement | Tâche de la section 9 |
| Publication | Après les tests | A3 (ADR-001) : fichier versionné et pointeur `db/current.json` en un seul commit dans le jeu de données public Hugging Face, sans déploiement ; les instances changent de version en 15 minutes au plus |
| Échec | Chaque exécution | Ticket automatique « Ingestão falhou » |

L'envoi du `repository_dispatch` exige une nouvelle étape dans le `daily_pipeline.yml` du dépôt `toronto-infrastructure-lakehouse`.

---

## 13. Exigences non fonctionnelles

| Catégorie | Exigence |
| :--- | :--- |
| Performance | Voie rapide < 10 s p50 ; triage + plan < 8 s ; aperçu < 15 s ; exploration et fiche < 500 ms |
| Reproductibilité | Chaque étude conserve question, plan, SQL, graine de l'échantillon et version des données ; elle peut être réexécutée |
| Transparence | Méthode, SQL, échantillon, niveau de confiance et réserves visibles sur tout résultat d'étude |
| Coût | Nul (section 10.1) |
| Testabilité | `npm test` (sans LLM), `npm run eval` (choix d'outil et verdicts du triage), `npm run qa` (conversations complètes) |
| Accessibilité | WCAG 2.2 AA ; tableau alternatif pour chaque graphique |

---

## 14. Risques et atténuations

| Risque | Impact | Atténuation |
| :--- | :--- | :--- |
| Corrélations fallacieuses présentées comme découvertes | Perte de crédibilité | Triage, permutation, Benjamini-Hochberg, normalisation, niveaux de confiance, jamais de langage causal |
| Triage trop rigide, qui refuse de bonnes questions | Frustration | Le verdict « reformuler » propose toujours des alternatives ; le jeu d'évaluation inclut des questions légitimes |
| Modèles gratuits faibles en raisonnement de triage | Verdicts erronés | Des règles déterministes issues du catalogue font l'essentiel ; le LLM rédige et classe le type seulement ; `eval` choisit le modèle |
| H3 et jointure spatiale trop lourds pour le paquet de la fonction | Échec du déploiement | Précalculer `events`/`signals` à l'ingestion ; la fonction ne fait que lire |
| Quota MotherDuck consommé par les études (option B) | Indisponibilité pour le mois | Budget par étude ; approbation obligatoire ; cache des résultats |
| Changement de schéma dans le lakehouse | L'ingestion casse | Tests de contrat issus du manifeste |

---

## 15. Critères d'acceptation (MVP)

- [ ] ADR-001 décidé avec mesures
- [ ] Noyau de données : manifestes, `catalog_datasets`, `events`, `signals`, `normalizers` pour les 5 jeux
- [ ] 6e jeu ajouté **avec un manifeste seulement** et croisable dans la même ingestion
- [ ] Voie rapide avec `rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`, `run_query`
- [ ] Analyste complet : triage, plan, aperçu, approbation, exécution, revue critique, présentation par règles
- [ ] `co_occurrence`, `lead_lag`, `correlate` et `anomalies` avec tests sur données synthétiques à effet connu
- [ ] Évaluation du triage ≥ 90 % dans les deux groupes (mauvaises questions et questions légitimes)
- [ ] Fil de découvertes publiant au moins 1 découverte revue par série (ou consignant qu'aucune n'est passée)
- [ ] Fiche de territoire et module Dig-Once fonctionnels
- [ ] Garde-fous de sécurité couverts par des tests
- [ ] Déploiement sur Vercel ; README avec exemples, lien du jeu de données et routine d'ingestion
