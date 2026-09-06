# Provider Ollama (local)

Date: 2026-09-05

## Résumé

L'extension peut indexer avec des modèles qui tournent en local via Ollama, sans clé API ni envoi des documents à un service tiers. Deux providers partagent les mêmes helpers ([`src/providers/ollama-shared.js`](../src/providers/ollama-shared.js)) :

- **Ollama (local)** — un seul appel : un modèle vision lit la page et remplit le schéma. Décrit dans ce résumé.
- **Ollama OCR + LLM (local)** — deux appels : un modèle OCR transcrit la page, puis un petit modèle « interprète » structure la transcription. Recommandé pour la sobriété et la fiabilité de lecture ; voir la section dédiée plus bas.

- Provider `ollama` dans [`src/providers/ollama.js`](../src/providers/ollama.js) : `POST /api/show` préalable (capabilities, modèle absent, origins), puis `POST {server}/api/chat`, image en base64 dans `images`, sortie structurée par schéma JSON (`format`). Échantillonnage laissé aux valeurs du modèle (pas de `temperature: 0` : gemma boucle en décodage glouton). Plafond `num_predict` de 3072 tokens, porté à 8192 quand le thinking est activé. `think` est piloté par le réglage **Thinking** des options (voir ci-dessous) et n'est envoyé qu'aux modèles ayant la capability `thinking`. Timeout 300 s (`requestTimeoutMs`).
- **Ne pas monter le timeout au-delà de 300 s** : Chrome tue une requête de service worker MV3 qui dépasse 5 minutes, quoi qu'on mette côté extension. Si une extraction locale prend 5 minutes, le problème est ailleurs — voir *Dépannage*. Cas observé le 2026-09-05 : `gemma4:12b-mlx` chargé en 3 s, prompt traité en 3 s, puis 25 000 tokens de « thinking » jusqu'à l'abort.

## Réglage Thinking (options → Ollama)

Stocké dans `providerOptions.ollama.thinking` (`off` par défaut). Déclaré dans `providers.ollama.settings` ([`provider-config.js`](../provider-config.js)), rendu automatiquement par la page d'options **et** par le toolbar de la page OFPRA (select « Thinking: … » à côté du provider et du modèle, [`content.js`](../content.js)) — les deux écrivent la même clé `storage.sync`, pour changer de mode entre deux pages sans rouvrir les options.

| Réglage | Effet | Quand |
| --- | --- | --- |
| `off` (défaut) | `think: false`, `num_predict: 3072`. Réponse directe, ~10-15 s sur Apple M5 Pro | Sûr avec tous les modèles ; le JSON a une forme fixe |
| `on` | `think: true`, `num_predict: 8192`. Le modèle raisonne avant le JSON | Modèles dont le thinking converge sous 8 k (`qwen3.8:27b`) ; meilleure application des règles (relations père/épouse, translittération conditionnelle, producteur) |
| `on-large` | `think: true`, `num_predict: 16384` | Modèles qui ont besoin de plus de place (`gemma4:12b` : 8-10 k). ~3 min sur M5 Pro ; au-delà de ~20 k tokens (ou sur machine plus lente) on heurte le mur des 5 min de Chrome |

`num_predict` est un plafond sur *tous* les tokens générés (raisonnement + réponse) ; Ollama n'a pas de budget de thinking séparé qui forcerait le modèle à conclure plus tôt. Augmenter le budget n'aide donc que si le modèle finit de lui-même sous le plafond **et** sous les 5 minutes.

Mesures du 2026-09-05, même image de test (fiche fictive), même prompt :

| Modèle | Thinking | Durée | Résultat |
| --- | --- | --- | --- |
| `gemma4:12b-mlx` | défaut, `low`, ou temp modèle, plafond 6000 | 83-154 s | **6000 tokens de thinking, zéro caractère de réponse** |
| `gemma4:12b-mlx` | défaut, temp modèle, plafond 32768 (2 runs) | 154 s / 185 s | Conclut à 8 358 puis 10 281 tokens. Run 1 : contenu non parsable. Run 2 : JSON valide mais date de naissance, date du document, numéro de rue, profession et nom de la mère faux — erreurs de *lecture*, que le raisonnement ne corrige pas |
| `gemma4:12b-mlx` | défaut, temp 0, sans plafond (run initial dans l'extension) | tué à 5 min | 25 000 tokens sans conclure : le décodage glouton fait boucler gemma |
| `gemma4:12b-mlx` | off | 7-10 s | JSON complet (mêmes erreurs de lecture) |
| `gemma4:12b-mlx-bf16` | off | 34 s (dont chargement des 24 Go) | Même lecture fausse que le nvfp4 (`1938`, épouse « Nina » inventée, doc `1991`) : **ce n'est pas la quantification**, c'est le 12B gemma4 sur cette image |
| `gemma4:12b-mlx-bf16` | on (16 k) | > 5 min | Toujours en train de raisonner à 5 min → mur de Chrome, inutilisable |
| `gemma4:e4b-mlx` | off | 3 s | Lecture juste mais incomplète (lieu, père, mère, profession manquants) |
| `gemma4:e4b-mlx` | **on** | **22 s** (2 096 tokens, thinking ~5 k caractères) | **Sujet parfait sur tous les champs.** Crée aussi 3 fiches quasi vides (épouse, père, mère) — question de prompt |
| `gemma4:e4b-mlx-bf16` | off | 17 s | Juste mais incomplète, nationalité « Russe » au lieu de « réfugié russe » |
| `gemma4:e4b-mlx-bf16` | on | 86 s | Moins bon que `e4b-mlx` : `MARTINOFF Olga`, `SOKOLOFF Anna` (translittération à tort), profession `null`, 4 fiches. bf16 = 4× plus lent, pas meilleur |
| `qwen3.8:27b-mlx` | on | 114 s | JSON complet, règles respectées (`MARTINOV` gardé car document en français, producteur extrait, épouse reliée) |
| `qwen3.8:27b-mlx` | off | 15 s | JSON complet mais `MARTINOFF` (translittération appliquée à tort) et producteur `null` |

Lecture de ce tableau (une seule image synthétique — à confirmer sur de vraies pages OFPRA) :

- Le 12B gemma4 lit mal cette image **quelle que soit la précision des poids** ; le thinking ne répare pas une mauvaise lecture, et en bf16 il dépasse le mur des 5 min.
- `gemma4:e4b-mlx` + Thinking On est le meilleur rapport précision/temps mesuré : 22 s, tous les champs justes, budget 8 k largement suffisant. `qwen3.8:27b` + On est aussi juste, 5× plus lent.
- bf16 n'apporte rien ici : plus lent, pas plus juste.
- Avec thinking, les petits modèles créent des fiches quasi vides pour les proches ; c'est le prompt (« if mentioned with enough details ») qu'il faudrait durcir, pas le provider.

Le thinking est donc **dépendant du modèle** : ne jamais le forcer en dur dans le code, dans un sens ou dans l'autre. Sur `gemma4:12b`, le budget n'est pas le levier : avec 16 k il finit, 12× plus lentement, sans lire mieux ; c'est le modèle qu'il faut changer. Si le budget est consommé sans réponse, le provider renvoie une erreur explicite qui renvoie vers ce réglage.

Pour aller au-delà des 5 minutes il faudrait changer d'architecture (réponse immédiate au message, extraction en tâche de fond avec keep-alive du service worker et réponse streamée, résultat renvoyé par `chrome.tabs.sendMessage`). Non fait : pour un batch de 30 pages à 3 min chacune, ce n'est de toute façon pas un usage souhaitable.

Note batch : les personnes extraites de la page précédente sont injectées dans le prompt (`CONTEXT FROM PREVIOUS PAGE`, [`src/indexing-prompt.js`](../src/indexing-prompt.js)) pour tous les providers, thinking ou pas — c'est ce qui permet à une page tapuscrite d'aider les pages manuscrites suivantes. Le thinking aide seulement le modèle à exploiter ce contexte.
- URL du serveur configurable dans les options (défaut `http://localhost:11434`, stockée dans `baseUrls.ollama`). Clé API optionnelle, envoyée en `Bearer` uniquement si un proxy authentifiant est devant Ollama.
- Découverte des modèles (bouton *Refresh*) : `GET /api/tags` filtré sur la capability `vision` (lue dans `/api/tags` sur les builds récents, sinon via `POST /api/show`). Un build qui n'expose aucune capability liste tous les tags.
- *Test Connection* : `POST /api/show` pour le modèle choisi. Le POST porte l'en-tête `Origin` comme l'appel d'extraction, donc une mauvaise config `OLLAMA_ORIGINS` (voir ci-dessous) apparaît au test et pas en pleine indexation. Il vérifie aussi la capability `vision`.

## Prérequis côté Ollama : `OLLAMA_ORIGINS`

**Sans ce réglage, toute requête de l'extension échoue en `HTTP 403` avec un corps vide.**

Ollama filtre l'en-tête `Origin` de chaque requête. La liste autorisée par défaut est `localhost`, `127.0.0.1`, `0.0.0.0` (http/https, tous ports), `app://*`, `file://*`, `tauri://*`, `vscode-webview://*`, `vscode-file://*`. Une extension Chrome envoie `Origin: chrome-extension://<id>`, qui n'y figure pas — y compris en GET. Les `host_permissions` du manifest n'y changent rien : Chrome laisse passer la requête, c'est le serveur Ollama qui la refuse.

Il faut donc ajouter l'origine de l'extension à `OLLAMA_ORIGINS`. Les origines par défaut restent autorisées en plus de celles configurées.

### Trouver l'ID de l'extension

- Affiché sous le champ *Ollama Server URL* dans les options de l'extension (hint), et dans `chrome://extensions` (mode développeur).
- Pour une extension non packagée, l'ID est dérivé du chemin absolu du dossier (SHA-256, 32 premiers hex, `0-f` → `a-p`) :

```sh
python3 -c 'import hashlib,sys; d=hashlib.sha256(sys.argv[1].encode()).hexdigest()[:32]; print("".join(chr(97+int(c,16)) for c in d))' /Users/Shared/www/chrome_ofpra/ofpra_auto_index_remote
```

- Exemple : le dossier `/Users/Shared/www/chrome_ofpra/ofpra_auto_index_remote` donne `nohimjfhhjikdickomacaiidcjehpadf`.
- **Déplacer le dossier ou packager l'extension change l'ID** et fait revenir le 403. `chrome-extension://*` évite ce problème mais ouvre Ollama à toutes les extensions de la machine.

### macOS avec Ollama.app

Ollama.app (vérifié sur 0.33.3) n'a pas de réglage natif pour les origines : ni dans son écran de settings, ni dans `~/.ollama/server.json`, ni dans sa base SQLite. Le serveur `ollama serve` est lancé par l'app et hérite de l'environnement launchd de la session utilisateur.

Pour la session en cours :

```sh
launchctl setenv OLLAMA_ORIGINS "chrome-extension://<id>"
```

Puis **relancer complètement Ollama.app** (le processus `Ollama`, pas seulement le serveur). Le `quit` AppleScript est refusé par l'app ; ce qui marche :

```sh
kill -TERM "$(pgrep -x Ollama)"; sleep 2; open -a Ollama
```

`launchctl setenv` ne survit pas au redémarrage. Pour persister, un LaunchAgent utilisateur rejoue le `setenv` à chaque login — `~/Library/LaunchAgents/local.ollama-origins.plist` :

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>local.ollama-origins</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/launchctl</string>
        <string>setenv</string>
        <string>OLLAMA_ORIGINS</string>
        <string>chrome-extension://<id></string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>LimitLoadToSessionType</key>
    <string>Aqua</string>
</dict>
</plist>
```

```sh
plutil -lint ~/Library/LaunchAgents/local.ollama-origins.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.ollama-origins.plist
```

Limite connue : au login, ce LaunchAgent et l'auto-démarrage d'Ollama.app (LaunchAgent `com.ollama.ollama` embarqué dans le bundle, via Squirrel) partent en parallèle. En pratique le `setenv` gagne largement, mais si un 403 réapparaît juste après un reboot, quitter/rouvrir Ollama suffit.

### `ollama serve` lancé à la main

```sh
OLLAMA_ORIGINS="chrome-extension://<id>" ollama serve
```

### Linux (systemd)

```sh
systemctl edit ollama.service
# [Service]
# Environment="OLLAMA_ORIGINS=chrome-extension://<id>"
systemctl daemon-reload && systemctl restart ollama
```

### Vérifier

```sh
B=http://127.0.0.1:11434; ORIGIN="chrome-extension://<id>"
curl -s -o /dev/null -w "%{http_code}\n" -H "Origin: $ORIGIN" -H "Content-Type: application/json" -d '{"model":"<modele>"}' $B/api/show   # attendu : 200 (404 si le modèle n'est pas tiré)
curl -s -o /dev/null -w "%{http_code}\n" -H "Origin: chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" $B/api/tags            # attendu : 403 (autres extensions toujours refusées)
launchctl getenv OLLAMA_ORIGINS                                                                                                   # macOS : valeur posée dans la session
grep -h OLLAMA_ORIGINS ~/.ollama/logs/server.log | tail -1 | grep -o 'OLLAMA_ORIGINS:\[[^]]*\]'                                   # ce que le serveur a réellement chargé
```

Attention en testant depuis Node ou curl **sans** en-tête `Origin` : Ollama accepte tout, ce qui ne prouve rien pour l'extension. Toujours tester avec `-H "Origin: chrome-extension://<id>"`.

## Modèles OCR (`deepseek-ocr`, `glm-ocr`, …)

- **Pourquoi `deepseek-ocr` n'apparaissait pas** : Ollama le déclare avec `capabilities: ["completion"]` sans `vision`, alors qu'il ne travaille que sur des images (`glm-ocr` déclare bien `vision`). Le filtre de découverte, le pré-check du provider et *Test Connection* utilisent donc la règle « `vision` déclaré **ou** nom/famille contenant `ocr` » (`isOllamaVisionModel`). Vérifier ce qu'Ollama déclare : `curl -s -X POST -d '{"model":"<tag>"}' http://127.0.0.1:11434/api/show | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["capabilities"], d["details"]["family"])'`.
- **Ce qu'ils valent dans ce pipeline** (mesuré 2026-09-06, même fiche fictive) :

| Modèle | Appel | Durée | Résultat |
| --- | --- | --- | --- |
| `deepseek-ocr:3b` | `/api/chat`, prompt « Free OCR. » | 3,1 s | **Transcription parfaite, mot pour mot** (là où `gemma4:12b` hallucinait) — sur cette page tapuscrite propre ; sur un vrai scan mixte il boucle, voir *Sur une vraie page OFPRA* |
| `deepseek-ocr:3b` | `/api/chat`, prompt « Transcribe this document. » | 15 s | Récit inventé : il a vu l'image mais ne suit pas une consigne libre — il attend ses prompts d'entraînement (« Free OCR. », « <\|grounding\|>Convert the document to markdown. ») |
| `deepseek-ocr:3b` | provider (prompt d'indexation + schéma JSON) | 21 s | Boucle jusqu'au plafond de 3072 tokens |
| `glm-ocr:bf16` | provider | 5,6 s | JSON valide… qui recopie le gabarit du prompt (`SURNAME Firstname`, `...`) |

Les modèles OCR sont des transcripteurs, pas des extracteurs : ils ne suivent pas les consignes d'indexation. Le provider « Ollama (local) » le dit explicitement quand l'un d'eux échoue et renvoie vers le provider **Ollama OCR + LLM**, qui les exploite correctement (section suivante).

## Provider Ollama OCR + LLM (local)

Pipeline en deux temps, dans [`src/providers/ollama-ocr.js`](../src/providers/ollama-ocr.js) — l'équivalent local de Mistral OCR + annotations :

1. **OCR** : `POST /api/chat` sur le modèle OCR avec son prompt natif (`deepseek-ocr` → « Free OCR. » ; autres modèles → consigne de transcription générique), image en base64, pas de schéma, plafond 4096 tokens. Une transcription vide est une erreur ; une transcription tronquée (plafond atteint) est signalée dans le statut mais le pipeline continue.
2. **Interprétation** : `POST /api/chat` sur l'interprète avec le prompt d'indexation + la transcription (déclarée « authoritative for typed and printed text ») + le schéma JSON. En mode *texte seul*, aucune image n'est envoyée : **l'interprète n'a pas besoin de vision**, ce qui ouvre les petits modèles texte. En mode *texte + image*, la page est jointe avec la consigne : transcription fiable pour le tapuscrit, **non fiable pour le manuscrit — relire chaque champ manuscrit soi-même sur l'image, lettre à lettre** (les modèles OCR garblent les noms, dates et adresses à la plume).

Les deux étapes envoient leur progression dans le statut de l'extension (« OCR with … », « OCR done (N characters). Structuring with … »).

### Réglages

| Où | Réglage | Valeurs | Défaut |
| --- | --- | --- | --- |
| Sélecteur de modèle | **Interprète** (`modelLabel` : « Interpreter model (structuring) ») | modèles chat installés, vision ou non, modèles OCR exclus (découverte) | `gemma4:e4b` |
| Réglage `ocrModel` (type `model`) | **Modèle OCR** | modèles de la famille OCR d'abord, puis autres modèles vision (liste `ocrModels` de la découverte, repli statique `qwen3-vl:8b-instruct` / `glm-ocr:bf16` / `deepseek-ocr:3b`) | `qwen3-vl:8b-instruct` |
| Réglage `structuringInput` | **Entrée de l'interprète** | `text` / `text+image` | `text` |
| Réglage `thinking` | **Thinking** | `off` / `on` / `on-large` (même réglage que le provider Ollama) | `off` |

Image : en mode *Prefer resized*, l'étape OCR reçoit la page réduite à **2200 px** (et non 1500 comme les autres providers) — sur une vraie page, glm-ocr retrouve 8/14 chaînes clés à 2200 px contre 7/14 à 1500, et la pleine taille (2818 px) n'apporte rien de plus. Un modèle OCR qui sait « penser » (modèle vision généraliste utilisé en OCR) reçoit `think: false`.

**Contexte épinglé (`num_ctx`)** : toutes les requêtes fixent `num_ctx` (32 768 pour l'interprète et la vision directe, 16 384 pour l'OCR). Sans cela, Ollama choisit le contexte d'après la VRAM disponible (`default_num_ctx=262144` sur un Mac à 52 Go) et le cache KV d'un 8B à 262 k tokens fait ~45 Go : `qwen3-vl:8b-instruct` seul occupait 45 Go et le modèle suivant échouait en `Metal Insufficient Memory`. Épinglé, il tient en 8-10 Go et trois modèles cohabitent.

Garde-fous de l'étape OCR (mesurés sur de vraies boucles) :

- **Plafond `num_predict: 4096`** — un garde-fou anti-boucle, pas une limite de taille : une page réelle fait 300-1500 tokens de texte. Le monter ne donne pas plus de texte : un modèle OCR qui décroche boucle jusqu'à sa fenêtre de contexte (deepseek-ocr : 8192) avec le même charabia. Le statut « OCR output hit the 4096-token cap » sur une page réelle signale donc une boucle, pas une page trop dense.
- **Détection de sortie dégénérée** (`describeDegenerateOcr`) : moins de 15 % de mots distincts sur ≥ 50 mots (« 1. 1. 1. … », « ##### 1-1933. » × 586) ou moins de 20 % de formes de lignes distinctes une fois les chiffres normalisés (compteur « ### 1.443.1948, 1.444.1948… »). → erreur explicite qui renvoie vers le menu OCR, l'interprète n'est pas appelé.
- **Queue répétitive coupée** (`trimRepeatedTail`) : une transcription correcte suivie d'une boucle (« Acte de de de de… », vu sur `gemma4:26b`) garde sa partie saine ; le statut le signale. Condition : au moins 40 mots lisibles avant la boucle — sinon (« 3 lignes de charabia puis 1300 × "1." », deepseek-ocr sur scan réel) c'est une boucle, rejetée.
- **Texte illisible** : moins de 3 mots comportant des lettres **une fois le balisage retiré** (ex. `<table><td colspan="2">` → 0 mot) → erreur « returned no readable text ».

Les deux menus déroulants OCR / interprète, plus l'entrée et le thinking, sont rendus dans la page d'options **et** dans le toolbar OFPRA (`Input: text`, `OCR: deepseek-ocr:3b`, …), à partir de la même déclaration `providers["ollama-ocr"].settings` ([`provider-config.js`](../provider-config.js)). Le réglage `ocrModel` est stocké tel quel (`providerOptions["ollama-ocr"].ocrModel`) : n'importe quel tag installé est valide, la liste ne sert qu'à choisir. *Test Connection* vérifie les deux modèles (`/api/show`), et exige la vision de l'interprète seulement en mode `text+image`.

### Mesures (2026-09-06, même fiche fictive, OCR = `deepseek-ocr:3b`, ~1-5 s selon que le modèle est déjà chargé)

Attendu : `MARTINOV Ivan | 12/03/1898 Kiev (Russie) | réfugié russe | marié | épouse MARTINOVA née PETROVA Olga | père MARTINOV Piotr | mère SOKOLOVA Anna | mécanicien | 14 rue de la Gare, Paris 10e | doc 05/06/1931 | Préfecture de Police`.

| Interprète (taille) | Entrée | Thinking | Total | Sujet principal | Fiches en trop |
| --- | --- | --- | --- | --- | --- |
| `gemma4:e4b-mlx` (8,8 Go) | texte | off | **9,8 s** | **Tout juste** | 0 |
| `gemma4:e4b` Q4 (9,6 Go, **sans vision**) | texte | off | 8,4 s | Tout juste, prénoms en minuscules | 0 |
| `gemma4:12b-mlx` (7,7 Go) | texte | off | 19,3 s | Lecture juste (ses erreurs en vision directe ont disparu) mais `MARTINOFF`/`SOKOLOFF` : translittération appliquée à un document français | 1 vide |
| `ministral-3:14b` Q4 (9,1 Go) | texte | off | 33 s | Tout juste, producteur complet | 3 vides |
| `gemma4:e4b-mlx` | texte + image | off | 12,9 s | Juste, arrondissement perdu dans l'adresse | 1 vide |
| `ministral-3:14b` | texte + image | off | 35 s | Tout juste | 3 vides |
| `gemma4:12b-mlx` | texte + image | off | 21,1 s | Idem texte seul (`MARTINOFF`) | 1 vide |
| `gemma4:e4b-mlx` | texte | on | 6,8 s | Tout juste | 3 vides |
| `ministral-3:14b` | texte | on (sans effet : pas de capability `thinking`) | 32,9 s | Tout juste, adresse « Paris (département de la Seine) » | 3 vides |

Lecture :

- **La transcription en amont règle le problème de lecture** : les trois interprètes lisent juste, y compris `gemma4:12b` dont les erreurs venaient de sa vision. Ce qui reste dépend du suivi des règles (le 12B translittère à tort un document français).
- **Meilleur rapport précision / temps / empreinte : `gemma4:e4b-mlx`, texte seul, thinking off** — 9,8 s dont ~5 s d'OCR, ~15,5 Go résidents avec `deepseek-ocr`. Le `gemma4:e4b` Q4 texte-only est quasi équivalent (8,4 s), au prix de la casse des prénoms.
- `ministral-3:14b` : irréprochable sur le sujet, producteur complet, mais 3× plus lent et systématiquement 3 fiches vides pour les proches.
- *Texte + image* n'apporte rien sur une page tapuscrite (+3 s) ; à réserver aux manuscrits.
- Les **fiches quasi vides pour les proches** (épouse, père, mère) apparaissent avec le thinking, l'image, ou ministral : c'est le prompt (« if mentioned with enough details ») qu'il faudrait durcir — commun à tous les providers, à traiter séparément.
- Réserve habituelle : une seule image synthétique tapuscrite. Sur manuscrit, la qualité dépend d'abord de l'OCR ; c'est là qu'il faudra comparer `deepseek-ocr` à `glm-ocr` et aux modèles vision généralistes via le menu OCR.

### Sur une vraie page OFPRA (2026-09-06)

Page `FROFPRA_A_OR29G_0022` (2818 × 3512) : formulaire tapuscrit (déclaration de nationalité, 28 janvier 1948) avec les champs d'identité et de longues notes **manuscrites** à la plume. Attendu : POTCHEPTZOFF Athina née JAZDOVITCH, née le 7-3-1900 à Salonique, turque, de Jean et Hélène Jane, 3 Cité Falguière Paris 15e, carte 47 AE 62900 du 18 juin 1947 ; mari Dimitri, né le 23-10-1899 à Davidovka, travailleur déporté, réfugié russe.

**Étape OCR seule** (score = chaînes clés retrouvées sur 14, essentiellement manuscrites) :

| Modèle OCR (taille) | Résolution | Durée | Résultat |
| --- | --- | --- | --- |
| `deepseek-ocr:3b` (6,7 Go) | 1500 / 2200 / pleine, deux prompts | ~25 s | **Boucle à chaque fois** (« 1. 1. 1. … », « ##### 1-1933. » × 586, compteur de dates) — parfait sur une page tapuscrite propre, inutilisable sur ce scan mixte |
| **`glm-ocr:bf16` (2,2 Go)** | 1500 | 7 s | 7/14 — tapuscrit quasi parfait, manuscrit partiel (« Jaydovitch », « 4.13-1900 », « Halguière 11e ») |
| **`glm-ocr:bf16`** | **2200** | 12 s | **8/14** — « Falguière » et « Zajdovitch » retrouvés ; pleine taille identique |
| `gemma4:e4b-mlx` (8,8 Go) | 1500 | 7 s | tapuscrit bon, manuscrit moins bon que glm-ocr |
| `qwen3.8:27b-mlx` (20 Go) | 1500 | 22 s | manuscrit médiocre (« Potchefzoff », « Denidr ») |
| `qwen3.8:27b-mlx` | 2200 | 29 s | le meilleur sur la cursive : `47 AE 62900` exact, « Dimitri », « travailleur déporté », « 23-10-1899 » — mais « 4/3-1900 », « 11e » |
| `gemma4:26b-mlx` (20 Go) | 1500 | 37 s | bon début (« 15e », « Dimitri », « Danilovka ») puis **boucle « de de de… »** — queue coupée par `trimRepeatedTail` |
| `mistral-small3.1:24b` (15 Go) | 1500 | 33 s | 6/14 — le seul à lire « 7-3-1900 », mais « Gandoritch », adresse fantaisiste |
| `mistral-small3.1:24b` | 2200 | 29 s | 4/14 — pire (« 28 février », « défroqué ») |
| `qwen3-vl:8b` (variante Thinking, 6,1 Go) | 2200 / 1500 | 75 s / 110 s | 4/14 / 5/14 — thinking non désactivable ; voir la variante `-instruct` ci-dessous |
| **`qwen3-vl:8b-instruct`** (6,1 Go, pas de thinking) | **2200** | **28 s** | **10/14 — le meilleur lecteur de cursive testé** : « Athina Potcheptzoff, née Jazdoritch », « 3, Cité Falguière, 15e », « 47.92.62900 », « Dimitri », « 23-10-1899 », « déporté » ; tapuscrit verbatim |
| `qwen3-vl:8b-instruct` | 1500 | 14 s | 9/14 (« Zagdoritch ») |
| `qwen3-vl:32b-instruct` (20,9 Go, 28,7 Go résidents) | 2200 | 67 s | 10/14 aussi, mais de meilleure qualité : `N° 47 A E 62900` exact, « né le 23-10-1899 à **Davidovka** » (seul à le lire), « Livret de fam. dét. par le Maire du 15e » ; « Zadorovitch », « 4-3-1900 » |
| `HSR-DeepThink/strike-ocr` (6,7 Go) | 2200, « Free OCR. » | 5,7 s | **0/14 — invention plausible** (« Thierry Votchkovsky », « Je suis marié avec une femme de 1-1-1933 ») ; c'est `deepseek-ocr:latest` (`parent_model`, mêmes poids F16) + un system prompt « handwriting recognition AI » et `temperature 0.2` — un prompt n'apprend pas la cursive |
| `HSR-DeepThink/strike-ocr` | 2200 / 1500, **prompts et paramètres de sa fiche** (« Extract text from this image », « Convert this handwritten page into markdown », `temperature 0.1`, `top_p 0.9`, `num_ctx 16384`) | ~25 s | **0/14** : à 2200 px « # Att. G. Toth … N° 1. 1. 1. 1. … » jusqu'au plafond (12 mots distincts / 1368) ; à 1500 px boucle sur son propre system prompt. Les autres prompts DeepSeek (« <\|grounding\|>OCR this image. », « OCR this image. ») bouclent aussi, sur strike-ocr comme sur deepseek-ocr. La fiche annonce `num_ctx 16384` alors que l'architecture est entraînée à 8192. Verdict : mêmes poids, mêmes décrochages, quel que soit le prompt |

Le cas `strike-ocr` illustre le mode d'échec le plus dangereux : du texte **inventé mais cohérent**, indétectable par les garde-fous structurels (qui attrapent les boucles, pas les fictions). Seule la relecture humaine le voit — un argument de plus pour un interprète fidèle et des commentaires qui citent le document.

Lecture : **le tapuscrit est acquis** (glm-ocr, 2,2 Go, 7-12 s). Sur la cursive, **`qwen3-vl:8b-instruct` se détache** (10/14 à 2200 px, 28 s, 6 Go) — la variante *Instruct* répond directement là où `qwen3-vl:8b` (Thinking) ne sortait jamais de son raisonnement. Les autres modèles lisent chacun quelques champs différents, aucun ne les lit tous ; le « 7 » manuscrit de « 7-3-1900 » est lu « 4 » par tous. Les pages à forte part manuscrite restent à relire ; le pipeline local dégrossit désormais correctement les deux.

**Pipeline complet** (OCR `glm-ocr:bf16` à 1500 px → interprète, thinking off) :

| Interprète | Entrée | Durée | Résultat |
| --- | --- | --- | --- |
| `gemma4:e4b-mlx` | texte | 9,4 s | 2 fiches (Athina + mari relié en conjoint), tapuscrit bien structuré, date du document juste ; les champs manuscrits reprennent **fidèlement** les erreurs de l'OCR (« Jaydovitch », « 04/13/1900 », « Halguière, 11e ») |
| `gemma4:e4b-mlx` | texte + image | 10,2 s | idem, mère « Hélène Jane » retrouvée ; l'image ne corrige pas la cursive (e4b ne la lit pas mieux) |
| `ministral-3:14b` | texte + image | 36 s | **brode** : « Travailleur d'orfèvrerie » (à partir de « d'forté »), « Réfugié russe (naturalisée turque) », date du document fausse (18/02/1947) |
| `deepseek-ocr:3b` → `gemma4:e4b-mlx` | texte | 27 s | **Erreur nette** : « OCR model deepseek-ocr:3b looped instead of transcribing the page (1367 words but only 12 distinct) » |

L'interprète `gemma4:e4b` est fidèle à la transcription — c'est ce qu'on veut : les erreurs sont traçables à l'OCR, pas inventées.

**Interprètes vision relisant le manuscrit** (OCR à 2200 px, prompt image adapté : « la transcription est fiable pour le tapuscrit, non fiable pour le manuscrit — relis chaque champ manuscrit toi-même sur l'image ») :

| Interprète | Entrée | Thinking | Durée | Résultat |
| --- | --- | --- | --- | --- |
| `gemma4:e4b-mlx` | texte | off | 23 s | « Falguière, 15e » et « Zajdovitch » retrouvés grâce aux 2200 px ; mais invente des `[Firstname missing]` et mêle les parents |
| `mistral-small3.1:24b` (15 Go) | texte + image | — (pas de capability) | 19 s | **Échec** : boucle jusqu'au plafond de 3072 tokens sur la sortie structurée. Bon lecteur de dates en OCR, mauvais interprète |
| `qwen3.8:27b-mlx` (20 Go) | texte + image | off | 59 s | `ZAJDOVITCH` ✓, carte `47.AE.62900` lue sur l'image ✓, parents `ZAJDOVITCH Jean / Hélène` (règle du nom de jeune fille bien appliquée) ; mais « divorcée » inventé, `13/04/1900`, « Sinitri » |
| `qwen3.8:27b-mlx` | texte + image | **on** | **167 s** | **Le plus pertinent mesuré** : `Turque (réfugiée russe)`, mariée, `04/03/1900` (7 lu 4), « Travailleur déporté », mari `23/10/1899` ✓, commentaires riches. Restent « Dinitri », lieu de naissance du mari faux, n° de rue perdu |

**`qwen3-vl` (8b Q4 6,1 Go / 30b MoE 19,6 Go) — attention** : dans Ollama 0.33.3 ces modèles **ignorent `think: false`** (`false`, omis ou `true` : même comportement) — tout le raisonnement part dans `message.thinking`, `content` reste vide tant que le budget n'est pas suffisant, et le 30b s'est arrêté muet à 2048 tokens. Le provider le signale désormais explicitement (« kept thinking despite Thinking being Off … this model ignores think:false ») au lieu de « No content returned ». Avec Thinking **On** (8 k) le 8b répond : en OCR seul, 75 s à 2200 px (7,4 k caractères de raisonnement puis 1230 de transcription) et 110 s à 1500 px, pour 4-5/14 chaînes clés — seul modèle à lire « **Athina** » et « 3 … 15° », mais « Jaglowska », « 23-3-1900 ». Même niveau que les autres sur la cursive, en beaucoup plus lent. En **interprète** (glm-ocr → qwen3-vl:8b, texte + image, Thinking On 8 k) : **échec après 240 s**, 29 462 caractères de raisonnement sans réponse — le prompt d'indexation le fait penser bien au-delà du budget compatible avec le mur des 5 minutes. Verdict : inutilisable dans ce pipeline tant qu'Ollama ne lui coupe pas le raisonnement ; à retester quand `think: false` sera honoré pour cette famille. Note : Qwen3-VL consomme ~3800 tokens d'image à 2200 px (1800 à 1500), soit 2 à 4× plus que gemma4.

**Avec `qwen3-vl:8b-instruct` dans le rôle qui lui va — l'OCR** (2200 px, `num_ctx` épinglé, mémoire libérée) :

| Config | Durée | Résultat |
| --- | --- | --- |
| Vision directe `qwen3-vl:8b-instruct` (provider Ollama) | 36 s (chargement inclus) | Lecture très bonne (« POTCHEPTZOFF Athina », JAZDORITCH, adresse exacte, carte `47.AE.62900` en commentaire) mais **règles faibles** : père « IVANOFF Jean » inventé, mari « DINITRI Dimitri » |
| OCR instruct → `gemma4:e4b-mlx`, texte | 38 s | Confus : « REUSS Dimitri » (pris sur la mention manuscrite « Reus »), mari dédoublé |
| **OCR instruct → `gemma4:e4b` (Q4, texte seul)** | **22 s** | **Le plus propre** : Turque, mariée, conjoint `POTCHEPTZOF Dimitri` bien relié, `23/10/1899`, « travailleur déporté », adresse ; scories : un F manquant, prénom en minuscules, « 15e » perdu |
| OCR glm-ocr → `qwen3-vl:8b-instruct`, texte + image | 48 s | Moins bon que la vision directe : la transcription glm garblée pollue un interprète qui lit mieux qu'elle — **le meilleur lecteur doit être en amont** |
| **Vision directe `qwen3-vl:32b-instruct`** (« mode solo ») | **91 s**, 28,7 Go résidents | **Le meilleur résultat structuré en un appel** : POTCHEPTZOFF Athina, Turque, mariée, conjoint `POTCHEPTZOFF Dimitri` juste, père `ZADOROVITCH Jean` (règle du nom de jeune fille bien appliquée), adresse exacte, mari 23/10/1899 travailleur déporté. Scories : mère au nom du père, profession « Réfugiée russe » mal casée, producteur « OFPRA » inventé |

Arbitrage — trois paliers, à choisir page par page depuis le toolbar :

| Palier | Config | Durée / page | Résident | Ce qu'on obtient |
| --- | --- | --- | --- | --- |
| **Sobre** | OCR `glm-ocr` (tapuscrit) ou `qwen3-vl:8b-instruct` (manuscrit) → interprète `gemma4:e4b`, texte seul | 10-22 s | 11-17 Go | Tapuscrit excellent ; manuscrit dégrossi, fidèle à l'OCR, quelques scories de forme (casse, un F) |
| **Solo** | Vision directe `qwen3-vl:32b-instruct` (provider Ollama) | ~90 s | ~29 Go | Le meilleur structuré en un appel : relations et règles bien appliquées, quelques inventions (producteur) |
| **Lourd** | OCR `glm-ocr` → `qwen3.8:27b` image + thinking | ~3 min | ~22 Go | Comparable au solo, plus lent ; le thinking n'apporte plus grand-chose face au 32B Instruct |

Dans tous les cas, le « 7 » manuscrit lu « 4 » et les prénoms des parents du mari (« Frau et Budokio » pour Ivan et Eudokia) restent à relire humainement.

## Permissions Chrome

- `manifest.json` accorde `http://localhost:11434/*` et `http://127.0.0.1:11434/*` d'office.
- Pour un serveur sur une autre machine (box GPU sur le LAN), `optional_host_permissions` couvre `http(s)://*/*` : la page d'options demande l'accès à cette origine au moment du *Save*, *Test* ou *Refresh* (`chrome.permissions.request`, appelé depuis le geste utilisateur). Sans cet accord, la requête échoue côté Chrome, pas côté Ollama.

## Dépannage

| Symptôme | Cause | Action |
| --- | --- | --- |
| `Ollama request failed (HTTP 403)` / `Ollama rejected this extension's origin` | `OLLAMA_ORIGINS` sans l'origine de l'extension, ou app non relancée après le réglage | Voir ci-dessus ; le message d'erreur donne la commande avec l'ID exact |
| `model "x" is not installed … Run: ollama pull x` | Tag absent du serveur | `ollama pull <modele>` puis *Refresh* |
| `Cannot reach Ollama at …` | Serveur arrêté ou URL fausse | `curl http://127.0.0.1:11434/api/version` ; vérifier l'URL dans les options |
| `Request timed out` / `signal is aborted without reason` après 5 min | Génération qui ne s'arrête pas, pas de la lenteur : regarder `speculative decode stats … accepted=NNNNN` et la durée `POST "/api/chat"` dans `~/.ollama/logs/server.log` | Vérifier que le plafond `num_predict` est bien envoyé (version du provider) ; Thinking sur Off ; autre tag. Ne pas monter le timeout (plafond MV3 de 5 min) |
| `Ollama used its whole N-token budget thinking without finishing the JSON` | Thinking On sur un modèle qui raisonne trop long pour le budget (ex. `gemma4:12b` à 8 k) | Passer Thinking sur Off, essayer `on-large`, ou choisir un modèle dont le thinking converge vite (ex. `qwen3.8:27b`) |
| `… kept thinking despite Thinking being Off … this model ignores think:false` | Modèle dont Ollama ne sait pas couper le raisonnement (`qwen3-vl` en 0.33.3) | Passer Thinking sur On (8 k) ou le grand budget pour ce modèle, ou en choisir un autre |
| `… spent its whole N-token budget thinking (… characters of reasoning, no answer)` | Idem, budget On insuffisant | `on-large` (16 k), ou autre modèle |
| `Ollama stopped after 3072 output tokens without finishing the JSON` | Le modèle boucle dans le JSON (chaîne ou tableau sans fin) | Autre modèle / autre quantification ; image en *Prefer resized* |
| Vrai cas de lenteur (CPU sans GPU, gros modèle) | Génération légitime > 5 min | Modèle plus petit ; le plafond de 5 min est incontournable dans le service worker |
| *Test Connection* vert mais extraction en erreur JSON | Sortie structurée (`format` = schéma) mal supportée par le runner du modèle | Essayer un autre tag ; point à surveiller sur les tags `-mlx` |
| Refresh liste des modèles sans vision | Build Ollama sans `capabilities` | Normal : tous les tags sont listés, choisir un modèle vision à la main |
| Un modèle installé n'apparaît pas après Refresh | Ollama ne le déclare pas `vision` et son nom/famille ne contient pas `ocr` | Vérifier `/api/show` (voir *Modèles OCR*) ; le saisir en *Custom model ID* si c'est bien un modèle image |
| `OCR models like … transcribe text but do not follow the indexing instructions` | Modèle OCR utilisé comme extracteur dans le provider « Ollama (local) » | Passer au provider « Ollama OCR + LLM », ou choisir un modèle vision conversationnel |
| `OCR model "…" cannot read images` | Modèle OCR choisi sans vision ni famille OCR | Choisir un modèle dans la liste OCR (Refresh), ex. `deepseek-ocr:3b` |
| `Model "…" has no vision capability; set "Structuring input" to transcription only` | Interprète texte-only avec l'entrée `text+image` | Passer l'entrée en `text`, ou choisir un interprète vision |
| `OCR model … returned no text for this page` | L'OCR n'a rien lu (image vide, très dégradée, ou modèle OCR inadapté) | Essayer un autre modèle OCR, *Prefer full size* |
| Statut « OCR output hit the 4096-token cap » sans erreur | Page réellement très dense (rare : > 3000 mots) | La transcription est tronquée mais l'extraction continue ; vérifier le résultat. Ne pas monter le plafond : sur une page normale ce statut signale une boucle, désormais rejetée |
| `OCR model … looped instead of transcribing the page` | Le modèle OCR a décroché (deepseek-ocr sur scan mixte tapuscrit/manuscrit) | Changer de modèle OCR dans le menu (glm-ocr:bf16 lit ces pages) ; *Prefer full size* n'y change rien |
| Statut « OCR output ended in a loop (N repeated words); kept the transcription before it » | Boucle en fin de transcription (gemma4:26b) | Rien à faire, la partie saine est utilisée ; envisager un autre modèle OCR si fréquent |
| `OCR model … returned no readable text` | Sortie réduite à du balisage ou vide | Autre modèle OCR ; *Prefer full size* |

## Fichiers

- [`src/providers/ollama-shared.js`](../src/providers/ollama-shared.js) — helpers communs : schéma, prompt de sortie, en-têtes, `/api/show`, `/api/chat`, thinking, erreurs (403/404/réseau/sortie tronquée), détection vision/OCR
- [`src/providers/ollama.js`](../src/providers/ollama.js) — provider « Ollama (local) », un appel vision
- [`src/providers/ollama-ocr.js`](../src/providers/ollama-ocr.js) — provider « Ollama OCR + LLM (local) », OCR puis interprétation, statuts de progression
- [`src/provider-registry.js`](../src/provider-registry.js) — enregistrement, résolution de `baseUrl`
- [`background.js`](../background.js) — clé API facultative (`requiresApiKey === false`), timeout par provider
- [`provider-config.js`](../provider-config.js) — entrées `ollama` et `ollama-ocr` (`settings` : Thinking, OCR model, Interpreter input), `baseUrls`, `providerOptions`, découverte `/api/tags` + `/api/show` (listes `models` et `ocrModels`), `getProviderOptionChoices`, `buildOllamaOriginHint`
- [`options.js`](../options.js) / [`options.html`](../options.html) — champ *Ollama Server URL*, permission runtime, `testOllamaConnection`
- [`manifest.json`](../manifest.json) — `host_permissions` localhost, `optional_host_permissions`
