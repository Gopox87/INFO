# INFO — objectifs long terme des entreprises

Pipeline qui extrait les **objectifs long terme publiés par les entreprises**
(ex. « chiffre d'affaires 2030 de 44 à 60 Md€ », « marge brute 56–60 % ») à partir
des documents officiels des registres (SEC EDGAR, ESEF via filings.xbrl.org), avec :

1. un **extracteur à règles** (B) qui repère et note des candidats ;
2. un **juge IA local open-source** (llama.cpp + Qwen2.5 Instruct GGUF) qui valide, corrige ou rejette ;
3. une **vérification finale programmatique** (anti-hallucination / anti-injection) ;
4. des fichiers `resultats/<SYMBOLE>.json` lus par une application mobile, et des
   journaux détaillés dans `journaux/`.

## Architecture

| Fichier | Rôle |
|---|---|
| `src/registres.js` | Récupération SEC (submissions, 8-K/6-K/10-K/20-F, exhibits ex-99) et ESEF ; HTML/PDF -> texte (PDF via `unpdf`). `fetch` injectable, délai >= 150 ms entre requêtes SEC, liens retenus uniquement `https://www.sec.gov/` ou `https://filings.xbrl.org/`. |
| `src/pipeline.js` (pré-tri) | Tous les documents sont lus et passés à l'extracteur sans IA ; seuls les 40 meilleurs candidats de l'entreprise (long terme, document Investor Day/strategy, score, date) vont au juge ; puis cohérence métrique/unité et dédoublonnage par date (version la plus récente). |
| `src/extracteur.js` | Extracteur B : blocs (titres, paragraphes, lignes de tableau), candidats, scores, zone de contexte. **Compatible Node 18 sans ICU.** |
| `src/nombres.js` | Normaliseur de nombres (`€44–60bn`, `1.234,56`, `mid-30s`, `>35%`…). **Compatible Node 18 sans ICU.** |
| `src/familles.js` | Familles de métriques (synonymes : CAGR de ventes = croissance du CA ; marge core = marge opérationnelle) pour les versions successives et le statut « métrique connue » des objectifs incertains. |
| `src/analyse.js`, `src/analyse-worker.js`, `src/plafond.js` | Conversion HTML/PDF -> texte + extraction des candidats **dans un `worker_threads`** avec délai (60 s ; 150 s pour un PDF) et `terminate()` : un blocage synchrone du processeur ne peut plus figer l'entreprise, le document est ignoré et journalisé (« délai d’analyse dépassé »). Texte analysé plafonné à 3 Mo par document (début + passages d'objectifs). Une ligne de progression sur stderr par document et par groupe jugé. |
| `src/elargissement.js` | Élargissement progressif du contexte (4 étapes max, borné par la section), puis « chercher ailleurs » (5 zones max), sinon « incertain ». |
| `src/juge.js` | Interface llama.cpp (`llama-server` HTTP local ou `llama-cli`) et API OpenAI locale (LM Studio / Ollama), JSON schema, température 0, seed fixe ; **un appel par paragraphe** (candidats du même bloc jugés ensemble) ; consignes fixes en tête du prompt (cache du préfixe) ; juge factice pour les tests. |
| `src/verification.js` | Chaque nombre et année de la sortie doit figurer (normalisé) dans le contexte envoyé, sinon rejet `non_verifie`. |
| `src/journal.js` | Journaux `journaux/<SYM>.md` + `.json` et `journaux/RESUME.md`. |
| `src/resultats.js`, `schema/resultats.schema.json`, `src/valider-resultats.js` | Contrat `resultats/<SYM>.json` (64 Ko max, URL https sec.gov / filings.xbrl.org, texte brut) et validateur sans dépendance, réutilisable par l'app (**Node 18 sans ICU**). |
| `src/pipeline.js`, `bin/lancer.js` | Orchestration pour une liste de symboles (`config/entreprises.json`). |
| `src/lancement.js`, `bin/resume.js` | Lecture des arguments (`--symboles`, `--sortie`), choix du juge (`JUGE`), régénération de `journaux/RESUME.md` à partir de tous les journaux JSON. |
| `.github/workflows/extraction.yml` | Exécution manuelle (`workflow_dispatch`) uniquement : un job par symbole (matrice, 10 en parallèle), puis un job final qui commit tout. |

### Boucle de décision (anti rejet en boucle)

Pour chaque candidat : contexte étape 0 (bloc) -> 1 (+1 paragraphe avant) -> 2 (+1 après) ->
3 (+2 avant, titres de section/chapitre) -> 4 (notes de tableau). À chaque étape le juge répond
`valide`, `corrige`, `rejete` ou `contexte_insuffisant`.

* `contexte_insuffisant` **n'est jamais un rejet** : on élargit.
* `rejete` exige une raison de la liste fermée : `pas_un_objectif`, `chiffre_historique`,
  `autre_metrique`, `autre_perimetre`, `hypothese_scenario`, `autre`. Un rejet sans raison valide est
  requalifié en contexte insuffisant.
* Si l'élargissement n'aboutit pas : « chercher ailleurs » dans les 5 autres zones les mieux notées ;
  sinon statut `incertain` (non confirmé), publié seulement si le score de l'algorithme est élevé.

## Règles de sécurité

* Les documents récupérés sont des **données inertes**. Le juge n'a ni outil ni accès Internet ; son prompt encadre
  le texte par des délimiteurs et lui dit d'ignorer toute instruction du texte ; les délimiteurs et jetons de chat
  présents dans le texte sont neutralisés ; la sortie est contrainte par un JSON schema.
* **Vérification programmatique finale** : tout nombre et toute année produits par le juge doivent exister dans le
  texte envoyé. Limite connue : un nombre réellement présent dans le texte mais détourné ne serait pas détecté par
  cette seule vérification ; d'où le schéma fermé, le contrôle des valeurs corrigées et l'extrait conservé dans les résultats.
* Seuls les liens `https://www.sec.gov/` et `https://filings.xbrl.org/` sont suivis ou publiés ; le validateur refuse tout autre lien.
* Dépôt public : aucune donnée personnelle, aucune clé, aucun secret. User-Agent SEC lu depuis la variable
  d'environnement `SEC_USER_AGENT`, à défaut `BourseLive-INFO/1.0 (recherche publique)`.
* Workflow : `workflow_dispatch` uniquement, `contents: read` partout sauf le job final (`contents: write`), actions épinglées par SHA complet,
  entrée `symboles` validée par regex et passée par variable d'environnement ; `SEC_USER_AGENT` n'est lu que par l'étape qui lance le pipeline.
* Les extraits sont destinés à un **affichage en texte brut** (pas de HTML).

## Licence du modèle — à confirmer avant usage

* Qwen2.5-3B-Instruct : licence « Qwen Research » (à confirmer avant usage : usage commercial restreint).
* Qwen2.5-7B-Instruct : Apache-2.0 (à confirmer avant usage).

Vérifier la licence exacte de la taille choisie (`config/modele.json`, champ `defaut`) avant tout usage.

## Lancer (manuellement)

Tests (aucun accès réseau, fixtures synthétiques) :

```
npm test        # équivaut à : node --test "test/*.test.js"
```

Remarque : avec Node 22, `node --test test/` (dossier seul) échoue ; utiliser le motif ci-dessus ou `node --test`.

Exécution locale (nécessite un `llama-server` déjà démarré sur 127.0.0.1:8080) :

```
npm ci --omit=dev
SEC_USER_AGENT="Nom de l'application (contact)" node bin/lancer.js --symboles ASML,MSFT
```

Via GitHub : onglet Actions -> « Extraction des objectifs long terme » -> Run workflow, saisir les symboles.
Le workflow lance **un job par symbole** (jusqu'à 10 en parallèle, chacun avec son propre `llama-server`) ; chaque job
téléverse `resultats/<SYM>.json` et `journaux/<SYM>.{md,json}` en artefact, puis un job final les télécharge, régénère
`journaux/RESUME.md` (`node bin/resume.js`), valide `resultats/` et fait un seul commit.

### Vitesse du juge

* **Un appel par paragraphe** : les candidats retenus du même document et du même bloc sont jugés en un seul appel
  (prompt avec candidats numérotés, la réponse est un tableau de verdicts). Chaque verdict suit ensuite le chemin habituel
  (vérification, cohérence, élargissement **par candidat** si `contexte_insuffisant`). Le journal garde une entrée par candidat
  (« jugé en groupe de N »).
* **Cache du préfixe** : les consignes fixes sont au début du prompt, identiques à chaque appel ; `cache_prompt: true` ;
  `llama-server` est lancé avec `-t $(nproc) --parallel 1`.

## Lancer sur son PC (Windows, RTX)

Le juge tourne dans LM Studio (API compatible OpenAI, uniquement sur `127.0.0.1`/`localhost` : le juge reste local).

1. Installer **Node.js 22** (https://nodejs.org).
2. Installer **LM Studio** (https://lmstudio.ai).
3. Dans LM Studio, télécharger **« Qwen2.5 7B Instruct GGUF »** en quantification **Q4_K_M**, puis le charger (déchargement GPU au maximum).
4. Onglet « Developer » : **démarrer le serveur local** (par défaut `http://127.0.0.1:1234`).
5. Dans PowerShell :
   ```
   git clone https://github.com/Gopox87/INFO
   cd INFO
   npm ci
   $env:SEC_USER_AGENT="BourseLive votre-adresse"
   $env:JUGE="openai"
   $env:JUGE_MODELE="qwen2.5-7b-instruct"   # nom exact affiché par LM Studio
   node bin/lancer.js --symboles ASML
   ```
   Variables : `JUGE=openai`, `JUGE_URL` (défaut `http://127.0.0.1:1234`), `JUGE_MODELE` (nom du modèle chargé).
   Les résultats sont écrits dans `resultats/` et `journaux/` du dossier cloné.
6. **Comparer des modèles** : même commande, autre `JUGE_MODELE`, et un dossier de sortie différent pour ne rien écraser :
   ```
   $env:JUGE_MODELE="autre-modele"
   node bin/lancer.js --symboles ASML --sortie comparaison-autre-modele
   ```
   `--sortie <dossier>` écrit `<dossier>/resultats` et `<dossier>/journaux`.

Ollama : fonctionne aussi via son API compatible OpenAI (`$env:JUGE_URL="http://127.0.0.1:11434"`, `JUGE_MODELE` = nom du modèle Ollama).
Le format natif d'Ollama (`/api/chat` avec `format`) n'est pas géré. Toute URL autre que `http://127.0.0.1` / `http://localhost` est refusée.

## À faire avant le premier test

1. Autoriser `huggingface.co` (et les hôtes de redirection de téléchargement) dans l'environnement/réseau.
2. Remplir dans `config/modele.json` : `sha256` du GGUF choisi, `llama_cpp.tag` et `llama_cpp.commit` (le workflow échoue tant que `A_REMPLIR_AVANT_TEST` reste présent).
3. Vérifier la licence du modèle retenu (voir ci-dessus) et l'URL exacte du fichier GGUF (le dépôt 7B peut être découpé en plusieurs parties).
4. Définir le secret de dépôt `SEC_USER_AGENT` (nom + contact, SEC exige un User-Agent identifiant) ; sinon valeur générique.
5. Vérifier les CIK de `config/entreprises.json` et renseigner les LEI (ESEF) des sociétés européennes ; sans identifiant, l'entreprise est ignorée (ou cherchée par nom côté ESEF).
6. Vérifier la syntaxe du filtre de l'API `filings.xbrl.org` et le champ `report_url` (écrits sans appel réel, donc non éprouvés).
7. Vérifier que le schéma JSON avec types nullables (`["number","null"]`) est accepté par la version épinglée de llama.cpp.
