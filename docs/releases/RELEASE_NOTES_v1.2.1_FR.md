# REVÊTEMENT ERP — Notes de version v1.2.1

**Date :** 23 décembre 2026  
**Version :** 1.2.1  
**Android :** `dz.revetement.companion`, versionCode `121`  
**Dépôt :** `lunderclub9-gif/revatemnt`

## Contenu de cette mise à jour

- Correction de deux expressions conditionnelles Kotlin qui empêchaient la compilation de l'application Android native.
- Conservation de l'écran de connexion, de l'affichage/masquage du mot de passe et de l'icône adaptative Android.
- Les nouvelles installations Android utilisent par défaut le serveur de production déjà utilisé : `https://revetement-dz.shares.zrok.io`.
- L'adresse serveur déjà enregistrée sur un appareil reste prioritaire : cette mise à jour ne remplace pas les réglages existants.
- Conservation de l'identifiant Android `dz.revetement.companion`, des mécanismes de session chiffrée et de la file hors ligne.

## Serveur et données

Cette version ne migre pas vers Supabase et ne modifie pas le serveur Node.js, la base SQLite, les données métier, les secrets, ni le tunnel zrok existant. Android reste un client du serveur central actuel. Pour l'accès distant, le PC serveur doit être allumé, connecté à Internet, et le service ainsi que le partage zrok doivent fonctionner.

## Téléchargements

La publication officielle fournit le client Windows et l'APK Android signés, ainsi que leurs sommes SHA-256. Vérifiez les empreintes depuis `SHA256SUMS.txt` avant l'installation.
