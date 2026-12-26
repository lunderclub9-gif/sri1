# REVÊTEMENT — Compagnon Mobile Android (Kotlin + Jetpack Compose)

Application compagnon native connectée au même serveur backend **REVÊTEMENT ERP** (SQLite ou Supabase derrière l’API Express).

## Fonctionnalités incluses
- Connexion automatique à l’URL de déploiement injectée par la variable de build `REVETEMENT_DEFAULT_SERVER_URL`, avec vérification `/api/health`.
- Écran de configuration de secours si aucune URL n’est fournie ou si le serveur configuré est inaccessible.
- Authentification par session chiffrée (`EncryptedSharedPreferences` / Android Keystore).
- File hors ligne idempotente (`Idempotency-Key`) pour notes, tâches et événements (les paiements, approbations et mouvements de stock restent strictement en ligne).
- Polling périodique des rappels via `WorkManager`.
- Signature Release pilotée exclusivement par variables d’environnement (jamais de mot de passe en dur).

## Compilation locale ou CI
```bash
export KEYSTORE_PATH=/chemin/vers/release.keystore
export KEYSTORE_PASSWORD=...
export KEY_ALIAS=...
export KEY_PASSWORD=...

cd android
gradle assembleRelease
apksigner verify --verbose app/build/outputs/apk/release/app-release.apk
```

En CI GitHub Actions, configurer les secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` et `ANDROID_KEY_PASSWORD`, puis pousser un tag `v1.2.0` pour publier l’APK signé automatiquement.
