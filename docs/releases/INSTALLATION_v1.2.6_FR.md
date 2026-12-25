# REVÊTEMENT ERP v1.2.6 — Installation et mise à jour

## Téléchargements officiels
- Revetement-Server-1.2.6.zip : bundle serveur Windows et interface web.
- Revetement-Setup-1.2.6.exe : application bureau Windows x64.
- Revetement-Android-1.2.6.apk : application compagnon Android (API 26+).
- SHA256SUMS.txt : empreintes SHA-256 des fichiers publiés.

Téléchargez uniquement depuis la page GitHub Releases du dépôt officiel.

## Ordre recommandé
1. Sauvegardez la base SQLite et les fichiers téléversés du serveur.
2. Mettez à jour le serveur en suivant SERVER_UPDATE_FR.md.
3. Vérifiez http://127.0.0.1:3000/api/health et l'accès distant.
4. Installez l'EXE Windows par-dessus l'installation existante.
5. Installez l'APK Android par-dessus l'application existante. Ne désinstallez pas l'ancienne application afin de préserver les données locales et la signature.

## Nouveautés v1.2.6
- Navigation Android réorganisée pour refléter les trois familles de modules de l'ERP Web.
- Répertoire des 12 modules : Opérations & Terrain, Gestion & Ressources, Pilotage & Système.
- Accès Profil, synchronisation et paramètres depuis le répertoire Modules.
- Les fonctions non encore portées en natif sont explicitement indiquées « Web uniquement » ; elles ne sont pas présentées comme des écrans Android fonctionnels.
- Couleurs, authentification, synchronisation, file hors ligne et flux Projets/Tâches/Alertes existants conservés.

## Vérification d'intégrité
Comparez les empreintes des trois téléchargements à SHA256SUMS.txt avant installation.

## Données et sécurité
La livraison ne demande aucune suppression de données. Gardez le dossier de données, la base SQLite, les uploads, le fichier .env, les sauvegardes et le keystore. Sauvegardez avant la mise à jour du serveur.
