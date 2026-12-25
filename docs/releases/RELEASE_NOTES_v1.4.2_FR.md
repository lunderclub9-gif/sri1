# REVÊTEMENT 1.4.2 — Notes de version

## Fiabilité des notifications Android et Windows
- Les alertes filtrées ou bloquées par une autorisation système ne sont plus marquées comme déjà livrées.
- Les alertes Android non affichées restent en attente et un rattrapage est planifié à l'ouverture de l'application et après redémarrage.
- Les alertes urgentes et de priorité haute restent visibles jusqu'à leur prise en charge ou leur report, selon le comportement de la plateforme.

## Téléversement des documents
- Écriture asynchrone dans un fichier temporaire, puis publication atomique après écriture complète.
- Même protection appliquée au remplacement d'une version de document.
- Une erreur de vérification des rappels après sauvegarde ne transforme plus un téléversement réussi en échec.

## Interface
- Renforcement du thème sombre des listes déroulantes, avec prise en charge du picker personnalisable de Chromium/WebView2 lorsque disponible.

## Compatibilité et données
- Aucun changement de schéma SQLite ni migration destructive.
- Les routes et champs Base64 existants sont conservés.
- Aucun effacement ou réinitialisation des données.

## Vérifications
- Tests Web/serveur, lint et build Windows dans GitHub Actions.
- Tests unitaires Android et compilation APK de vérification dans GitHub Actions.
- Le rendu des listes déroulantes et le comportement des notifications doivent être confirmés sur appareils réels avant publication.
