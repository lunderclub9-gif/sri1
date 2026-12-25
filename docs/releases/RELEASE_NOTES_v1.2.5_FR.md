# REVÊTEMENT ERP — Notes de version v1.2.5

**Version :** 1.2.5  
**Android :** `dz.revetement.companion`, versionCode `125`  
**Dépôt :** `lunderclub9-gif/revatemnt`

## Opérations terrain Android
- Capture caméra haute résolution via un URI privé FileProvider, avec redimensionnement et compression JPEG afin de limiter la taille des fichiers.
- File d'attente photo hors ligne : les images JPEG et leurs métadonnées sont conservées localement dans l'espace privé de l'application.
- Nouvelle tentative de téléversement avec WorkManager lorsque la connexion réseau est disponible.
- Identifiant client stable pour permettre une réponse idempotente lors d'une nouvelle tentative après une réponse réseau perdue.

## Ressources humaines
- Indicateurs d'effectif total, collaborateurs actifs, congés et contrats arrivant à échéance dans les 45 jours.
- Recherche multi-critères, filtres par statut et département, et affectation d'un chantier au collaborateur.

## Interface et compatibilité
- Conserve la direction visuelle Futuristic Glass introduite précédemment : surfaces sombres, cartes soignées et accents bordeaux/magenta.
- Préserve les modules ERP existants, l'identité Android et la configuration de signature de production.
- Les changements de données sont additifs ; aucun reset ou migration destructive n'est prévu.

## Validation
Le CI automatisé du commit de fonctionnalités a validé les tests Android, le build Android debug, le contrôle TypeScript, le build Windows et les tests serveur/web. La publication officielle doit également passer les builds de production Windows, la signature Android approuvée et la génération du manifeste SHA-256. Les essais caméra/hors ligne sur appareil Android physique restent à effectuer après installation.
