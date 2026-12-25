# REVÊTEMENT ERP — Notes de version v1.2.4

**Version :** 1.2.4  
**Android :** `dz.revetement.companion`, versionCode `124`  
**Dépôt :** `lunderclub9-gif/revatemnt`

## Améliorations de l'application Android

- Recherche des projets par référence, nom, client et adresse du chantier.
- Présentation plus claire des résultats, compteurs, états vides, cartes de projet, progression et échéances.
- Recherche des tâches et filtres par état.
- Recherche et filtres des alertes : toutes, non lues et lues, avec compteurs et actions de lecture.
- Validation renforcée du journal de chantier : description minimale, durée positive limitée à 24 heures, prévention des doubles enregistrements et retours d'erreur/succès plus clairs.

## Interface Windows

- Mise en place d'une base visuelle commune « Futuristic Glass » : surfaces sombres, cartes vitrées, accents bordeaux/magenta et amélioration des éléments partagés de navigation, d'en-tête et de boutons.
- Cette livraison apporte une fondation visuelle commune ; elle ne signifie pas que chaque écran métier a été entièrement redessiné.

## Compatibilité et données

- Les changements décrits ici portent sur la présentation et les interactions des clients.
- Aucun changement de contrat API, de synchronisation, d'authentification ou de schéma de données n'est introduit par les deux PR de redesign fusionnées.
- Conservez l'installation existante et les données locales. Ne désinstallez pas Android avant la mise à jour.

## Validation de publication

Les fichiers d'installation ne sont officiels qu'après réussite des workflows de validation, de construction Windows, de signature Android avec le certificat de production approuvé et de publication GitHub Release. Consultez les assets et le manifeste SHA-256 de cette publication.

