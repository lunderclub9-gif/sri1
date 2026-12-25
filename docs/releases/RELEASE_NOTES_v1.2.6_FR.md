# REVÊTEMENT ERP — Notes de version v1.2.6

**Version :** 1.2.6  
**Android :** dz.revetement.companion, versionCode 126  
**Dépôt :** lunderclub9-gif/revatemnt

## Navigation Android
- Ajout d'une entrée Modules dans la navigation principale.
- Réorganisation du répertoire en trois groupes alignés sur l'ERP Web : Opérations & Terrain, Gestion & Ressources, Pilotage & Système.
- Présentation des 12 modules de l'ERP Web avec descriptions.
- Accès au Profil, à la synchronisation et aux paramètres depuis la page Modules.
- Les modules non encore disponibles nativement portent la mention « Web uniquement » pour éviter toute confusion.

## Compatibilité et conservation
- Conservation de la palette et du thème Android existants.
- Conservation des flux d'authentification, API, synchronisation, file hors ligne, notifications, Projets et Tâches.
- Aucun changement de schéma de données ou migration destructive dans cette livraison.

## Validation
La CI du commit de navigation a validé les contrôles Web/Server, les tests et le build Windows, ainsi que les tests unitaires Android et le build APK de vérification. La publication de production doit encore valider l'installateur Windows, l'APK Android signé avec le certificat approuvé et le paquet serveur. Les modules affichés « Web uniquement » ne sont pas des fonctions natives Android dans cette version.
