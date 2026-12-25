# REVÊTEMENT ERP v1.2.1 — Guide d'installation

## Android

1. Téléchargez `Revetement-Android-1.2.1.apk` depuis la page GitHub Releases.
2. Vérifiez son empreinte SHA-256 avec `SHA256SUMS.txt`.
3. Installez l'APK sur Android (autorisez temporairement l'installation depuis cette source si Android le demande).
4. Ouvrez REVÊTEMENT et connectez-vous avec votre compte habituel.

L'application utilise par défaut le serveur existant :
`https://revetement-dz.shares.zrok.io`

Si l'application a déjà enregistré une autre adresse de serveur, elle la conserve. Vous pouvez consulter ou modifier l'adresse depuis le réglage administrateur prévu dans l'application.

## Windows

Téléchargez `Revetement-Setup-1.2.1.exe`, vérifiez son empreinte SHA-256, puis exécutez l'installateur. Le client Windows se connecte au serveur central ; il n'installe pas un nouveau serveur.

## Important — serveur central inchangé

Le serveur reste hébergé sur le PC existant, avec sa base SQLite et son partage zrok actuel. Cette mise à jour des clients ne réinstalle pas le serveur, ne migre aucune donnée et ne modifie pas Supabase. Le PC serveur doit rester allumé et connecté à Internet pour l'accès distant.

## Vérification des fichiers

Comparez les empreintes calculées avec celles de `SHA256SUMS.txt`. N'installez aucun fichier dont l'empreinte ne correspond pas.
