# REVÊTEMENT ERP v1.2.5 — Installation et mise à jour

## Téléchargements officiels
- `Revetement-Server-1.2.5.zip` : bundle serveur Windows et interface web.
- `Revetement-Setup-1.2.5.exe` : application bureau Windows x64.
- `Revetement-Android-1.2.5.apk` : application compagnon Android (API 26+).
- `SHA256SUMS.txt` : empreintes SHA-256 des fichiers publiés.

Téléchargez uniquement depuis la page GitHub Releases du dépôt officiel.

## Ordre recommandé
1. Sauvegardez la base SQLite et les fichiers téléversés du serveur.
2. Mettez à jour le serveur avec le guide `SERVER_UPDATE_FR.md` fourni dans la publication.
3. Vérifiez `http://127.0.0.1:3000/api/health` puis l'accès distant.
4. Installez l'EXE Windows par-dessus l'installation existante.
5. Installez l'APK Android par-dessus l'application existante : ne la désinstallez pas, afin de conserver les données locales et la signature.

## Vérification d'intégrité
Dans PowerShell, depuis le dossier des téléchargements :
```powershell
Get-FileHash ".\Revetement-Setup-1.2.5.exe" -Algorithm SHA256
Get-FileHash ".\Revetement-Android-1.2.5.apk" -Algorithm SHA256
Get-FileHash ".\Revetement-Server-1.2.5.zip" -Algorithm SHA256
```
Comparez chaque valeur à `SHA256SUMS.txt`. N'installez aucun fichier dont l'empreinte diffère.

## Nouveautés terrain
- Capture photo Android en haute résolution avec compression JPEG.
- Mise en attente locale des photos lorsque le réseau est indisponible, puis tentative de synchronisation en arrière-plan lorsque la connexion revient.
- Recherche, filtres et indicateurs RH, avec affectation d'un chantier à un collaborateur.
- Refonte visuelle premium Futuristic Glass, accents bordeaux/magenta et surfaces sombres, issue de la version précédente.

## Données et sécurité
La mise à jour est conçue pour conserver la base SQLite, les comptes, les fichiers téléversés et la configuration locale. Ne supprimez pas le dossier de données, le fichier `.env`, les sauvegardes ou le keystore. Les photos en attente restent dans l'espace privé de l'application Android ; laissez l'application installée pour préserver cette file.

## Contrôles après installation
- Connectez Windows et Android au même serveur.
- Vérifiez l'ouverture de session et les permissions habituelles.
- Testez les modules ERP utilisés quotidiennement.
- Sur Android, testez l'autorisation caméra, une photo en ligne, puis une capture hors ligne suivie d'une reconnexion. La disponibilité du traitement en arrière-plan peut dépendre des réglages d'économie de batterie du téléphone.
