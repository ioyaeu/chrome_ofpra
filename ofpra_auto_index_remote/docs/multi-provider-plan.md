# Multi-Provider Vision Plan

Date: 2026-03-21

## Verdict

Oui, c'est jouable.

Le point clé est de ne pas juste "ajouter deux appels HTTP". Il faut séparer:

- le prompt métier OFPRA
- le schéma JSON cible
- la logique fournisseur
- la configuration UI / stockage

Si on fait ça proprement, Gemini, OpenAI et Mistral peuvent tous alimenter le même pipeline de remplissage de formulaire.

## Recommandation Produit

Premier lot recommandé:

- Gemini: conserver `gemini-2.5-flash` comme référence actuelle
- OpenAI: démarrer avec `gpt-4o`
- Mistral: démarrer avec `mistral-ocr-latest`

Pourquoi:

- OpenAI: `gpt-4o` supporte explicitement les entrées image et les Structured Outputs. C'est le candidat le plus simple pour obtenir un JSON stable sans trop de bricolage.
- Mistral: pour de l'archive scannée, leur stack Document AI / OCR est plus adaptée qu'un chat vision générique. Leur API d'annotations permet de sortir un JSON structuré sur schéma.

Option coût / latence pour plus tard:

- OpenAI: `gpt-4o-mini` comme variante économique après benchmark
- Mistral: éventuellement un modèle vision chat si l'OCR annotations s'avère trop rigide pour les pages multi-personnes

## Cible Fonctionnelle

Quel que soit le fournisseur, on veut toujours produire le même contrat applicatif:

```json
[
  {
    "surname_firstname": "SURNAME Firstname",
    "maiden_name": null,
    "birth_date": null,
    "birth_place": null,
    "nationality": null,
    "gender": null,
    "document_date": null,
    "father_name": null,
    "mother_name": null,
    "address": null,
    "profession": null,
    "producer": null,
    "language": null,
    "comments": null
  }
]
```

Le formulaire continue à ne connaître que ce format-là.

## Refactor recommandé

### 1. Extraire le coeur métier partagé

Créer des modules dédiés:

- `src/indexing-schema.js`
- `src/indexing-prompt.js`
- `src/providers/gemini.js`
- `src/providers/openai.js`
- `src/providers/mistral.js`
- `src/provider-registry.js`

Responsabilités:

- `indexing-schema.js`: schéma JSON unique et validation minimale
- `indexing-prompt.js`: prompt OFPRA commun, avec injection de `existingNames` et `previousData`
- `providers/*.js`: adaptation API par fournisseur
- `provider-registry.js`: catalogue des providers, modèles, labels et capacités

### 2. Garder `background.js` comme orchestrateur

`background.js` doit:

- lire la config stockée
- choisir le provider actif
- récupérer l'image
- appeler l'adapter du provider
- normaliser la réponse
- renvoyer le JSON unifié à `content.js`

Il ne doit plus contenir la logique Gemini en dur.

### 3. Uniformiser la configuration

Proposition de stockage:

```json
{
  "selectedProvider": "gemini",
  "selectedModelByProvider": {
    "gemini": "gemini-2.5-flash",
    "openai": "gpt-4o",
    "mistral": "mistral-ocr-latest"
  },
  "apiKeys": {
    "gemini": "",
    "openai": "",
    "mistral": ""
  }
}
```

Pourquoi ce format:

- on garde la mémoire du dernier modèle choisi par fournisseur
- on évite les collisions de clés
- l'UI peut proposer un changement rapide sans perdre la config des autres providers

## Évolution de l'UI

### Options

L'écran d'options doit passer d'un modèle Gemini-only à:

- un sélecteur `Provider`
- un champ API key par provider
- un sélecteur de modèle filtré par provider
- un bouton de test qui teste le provider courant

Recommandation UX:

- afficher les trois clés API dans des sections séparées
- afficher un seul provider actif
- afficher la liste de modèles dépendante du provider sélectionné

### Toolbar sur la page OFPRA

Le sélecteur actuel de modèle dans `content.js` doit devenir:

- soit un duo `provider + model`
- soit un seul menu hiérarchisé avec labels explicites

Je recommande `provider + model`, c'est plus clair et plus simple à maintenir.

## Choix techniques par fournisseur

### Gemini

Conserver l'approche actuelle:

- image encodée en base64
- prompt texte
- JSON demandé en sortie

C'est la base de comparaison.

### OpenAI

Approche recommandée:

- utiliser le Responses API
- envoyer texte + image
- demander une sortie structurée sur schéma JSON

Pourquoi:

- c'est l'API actuelle recommandée
- le support vision est standardisé
- on peut exiger une structure de sortie plus robuste qu'avec un simple "réponds en JSON"

### Mistral

Approche recommandée:

- utiliser `mistral-ocr-latest`
- tester d'abord la voie Document AI Annotations avec schéma document-level

Pourquoi:

- Mistral recommande explicitement Document AI pour OCR / data extraction
- l'API annotations est faite pour extraire des champs structurés à partir d'un document

Point d'attention:

- si le schéma "document_annotation" gère mal les cas multi-personnes complexes, prévoir un plan B avec modèle vision chat + structured output

## Plan d'action

### Phase 1. Stabiliser le contrat interne

- extraire le prompt OFPRA hors de `background.js`
- définir le schéma cible comme source de vérité
- écrire une fonction de normalisation / validation des champs

### Phase 2. Refactor Gemini sans changer le comportement

- déplacer l'appel Gemini vers `providers/gemini.js`
- faire passer `background.js` par une interface provider unique
- vérifier qu'on obtient le même comportement qu'aujourd'hui

### Phase 3. Ajouter OpenAI

- ajouter `providers/openai.js`
- intégrer clé API + modèle + test de connexion dans les options
- mapper la sortie OpenAI vers le contrat interne
- bench sur 5 à 10 fixtures OFPRA

### Phase 4. Ajouter Mistral

- ajouter `providers/mistral.js`
- commencer par `mistral-ocr-latest`
- tester `document_annotation` sur quelques documents représentatifs
- si la qualité structurelle est insuffisante, basculer vers vision chat + structured output

### Phase 5. Mettre à jour l'UI

- options multi-provider
- toolbar provider/model
- messages d'erreur spécifiques au provider

### Phase 6. Évaluation

- comparer Gemini / OpenAI / Mistral sur le même lot de fixtures
- mesurer:
  - exactitude des noms
  - translittération
  - extraction multi-personnes
  - stabilité du JSON
  - latence
  - coût

## Risques

- OpenAI et Gemini sont assez proches conceptuellement pour le multimodal JSON; Mistral OCR annotations est plus spécialisé et demandera sans doute plus d'ajustement.
- Le vrai risque n'est pas l'appel API, c'est la qualité métier sur les documents historiques, surtout translittération et multi-personnes.
- Il faudra ajouter des `host_permissions` pour les domaines OpenAI et Mistral.
- Les boutons "Test Connection" devront être différents selon le provider, car les endpoints et les modèles ne se testent pas de la même manière.

## Ce que je ferais en premier

Ordre recommandé:

1. extraire Gemini dans un provider dédié sans changer le résultat
2. introduire le schéma commun
3. ajouter OpenAI
4. bench
5. ajouter Mistral

Je ne ferais pas OpenAI et Mistral en même temps. Le refactor doit d'abord être prouvé avec Gemini pour éviter de casser le flux actuel.

## Sources officielles consultées

- OpenAI Models: https://developers.openai.com/api/docs/models
- OpenAI Images and vision: https://developers.openai.com/api/docs/guides/images-vision
- OpenAI GPT-4o: https://developers.openai.com/api/docs/models/gpt-4o
- OpenAI GPT-4o mini: https://developers.openai.com/api/docs/models/gpt-4o-mini
- Mistral Vision: https://docs.mistral.ai/capabilities/vision
- Mistral Structured Outputs: https://docs.mistral.ai/capabilities/structured_output/custom
- Mistral OCR Processor: https://docs.mistral.ai/capabilities/document_ai/basic_ocr
- Mistral Document AI Annotations: https://docs.mistral.ai/capabilities/document_ai/annotations
