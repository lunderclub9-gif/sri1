# REVÊTEMENT ERP v1.2.7 — Installation et mise à jour

## Téléchargements officiels

Les fichiers officiels seront publiés sur la page GitHub Releases du dépôt :
- `Revetement-Setup-1.2.7.exe` — application bureau Windows x64.
- `Revetement-Android-1.2.7.apk` — application compagnon Android (API 26+).
- `Revetement-Server-1.2.7.zip` — bundle serveur Windows et interface Web.
- `SHA256SUMS.txt` — empreintes SHA-256 des fichiers publiés.

Téléchargez uniquement depuis la page GitHub Releases du dépôt officiel.

## Ordre recommandé

1. Sauvegardez la base SQLite, les fichiers téléversés et les paramètres serveur.
2. Mettez à jour le serveur depuis le paquet officiel en suivant `SERVER_UPDATE_FR.md`.
3. Vérifiez `http://127.0.0.1:3000/api/health` et l'accès distant.
4. Installez l'EXE Windows par-dessus l'installation existante.
5. Installez l'APK Android par-dessus l'application existante.

Ne désinstallez pas l'ancienne application Android : cela peut supprimer des données locales et l'installation doit conserver la signature de publication compatible.

## Nouveautés v1.2.7

- Accès opérationnel aux 12 modules depuis le répertoire Android.
- Projets et Notes terrain accessibles dans des écrans natifs.
- Dix modules intégrés dans un WebView authentifié qui ouvre directement le module choisi.
- Notes terrain : recherche, création hors ligne, filtre partagé/privé et suppression avec confirmation.
- Améliorations de l'organisation du répertoire ERP, des liens profonds et de la mise en page responsive.

## Vérification d'intégrité

Comparez les empreintes des téléchargements à `SHA256SUMS.txt` avant installation.

## Données et sécurité

La mise à jour ne demande aucune suppression de données ni réinitialisation de compte. Conservez le dossier de données, la base SQLite, les uploads, le fichier `.env`, les sauvegardes et le keystore. Sauvegardez avant la mise à jour du serveur.
