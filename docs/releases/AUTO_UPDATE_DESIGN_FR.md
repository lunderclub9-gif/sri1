# REVÊTEMENT — Mise à jour des applications

## Android

Le client Android consulte la dernière release GitHub depuis l'écran **Profil & Sync**. Si une version supérieure est publiée et que l'APK correspondant existe dans les assets, l'utilisateur peut télécharger le paquet dans le stockage privé de l'application puis transmettre l'APK à l'installateur Android via FileProvider.

- L'application ne désinstalle jamais la version courante.
- Les données privées et la session restent dans le même package d'application.
- Android conserve son contrôle de signature : l'APK doit être signé avec le certificat de production déjà approuvé.
- Android peut demander l'autorisation « Installer des applications inconnues » et une confirmation explicite. Un APK distribué hors Google Play ne peut pas être installé silencieusement par une application ordinaire.
- Le téléchargement est limité au Wi-Fi ou réseau mobile autorisé par l'utilisateur; l'itinérance est désactivée.

Le mécanisme utilise le nom d'asset exact `Revetement-Android-X.Y.Z.apk`. Le workflow de release doit conserver ce nom.

## Windows — prérequis de signature

Le client Windows est construit avec Tauri 2. Le mécanisme natif Tauri Updater exige une paire de clés stable :

1. Générer une paire Tauri updater une seule fois.
2. Ajouter la clé publique dans `plugins.updater.pubkey` et les endpoints de release dans `plugins.updater.endpoints` de `src-tauri/tauri.conf.json`.
3. Enregistrer la clé privée et son mot de passe dans les GitHub Actions secrets `TAURI_SIGNING_PRIVATE_KEY` et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. Ajouter le plugin updater Tauri côté Rust et son API côté frontend, puis vérifier que les artefacts `.sig` sont publiés avec l'installateur.

**Ne pas générer une nouvelle paire à chaque build.** La clé privée ne doit jamais être committée. Sans la clé publique/privée persistante et les secrets du dépôt, un updater Windows signé ne peut pas être activé de façon sûre.

## Règles de publication communes

- Ne jamais supprimer ou remplacer les données métier lors d'une mise à jour.
- Ne pas publier si les tests et les signatures échouent.
- Conserver le même Android applicationId et le même certificat de signature.
- Une mise à jour d'application cliente ne remplace pas la mise à jour du serveur central; le serveur reste un artefact distinct.
