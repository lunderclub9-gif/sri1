# REVÊTEMENT ERP 1.4.4 — Guide d’installation (Français)

## Téléchargements officiels

Téléchargez uniquement les fichiers publiés dans la page GitHub officielle de la version **v1.4.4** :

- Windows : `Revetement-Setup-1.4.4.exe`
- Android : `Revetement-Android-1.4.4.apk`
- Serveur Windows : `Revetement-Server-1.4.4.zip`

Page des versions : https://github.com/lunderclub9-gif/sri1/releases

Vérifiez les empreintes SHA-256 à l’aide du fichier `SHA256SUMS.txt` joint à la même version. Ne réutilisez pas les sommes de contrôle de v1.4.3.

## Prérequis importants

REVÊTEMENT utilise un serveur central et une base de données persistante. L’application Windows, Android et le navigateur doivent pointer vers le serveur de l’entreprise.

Pour l’instance existante, l’URL publique configurée est :

`https://revetement-dz.shares.zrok.io/`

Le niveau gratuit de Zrok peut afficher une page intermédiaire « Visit Share » lors d’une première visite dans un navigateur. Cette page n’est pas l’écran de connexion REVÊTEMENT.

## Windows — application de bureau

1. Téléchargez `Revetement-Setup-1.4.4.exe` depuis la release v1.4.4.
2. Vérifiez son SHA-256 avec `SHA256SUMS.txt`.
3. Exécutez l’installateur et suivez les instructions.
4. Ouvrez REVÊTEMENT depuis le menu Démarrer ou le raccourci créé.
5. Connectez-vous avec votre compte existant.

L’application de bureau est un client du serveur REVÊTEMENT. L’URL par défaut doit être configurée pour l’environnement de déploiement au moment de la compilation.

## Android

1. Téléchargez `Revetement-Android-1.4.4.apk` depuis la release v1.4.4.
2. Vérifiez son SHA-256.
3. Installez l’APK sur l’appareil autorisé.
4. Lors d’une mise à jour, installez-le par-dessus l’application existante sans désinstaller l’ancienne version. Cela conserve normalement les données locales de l’application lorsque l’identifiant de package et le certificat de signature correspondent.
5. Ouvrez l’application et connectez-vous au serveur de l’entreprise.

N’effacez pas les données Android et ne désinstallez pas l’application pour effectuer une mise à jour normale.

## Web / PWA

Ouvrez l’URL HTTPS communiquée par l’administrateur de l’entreprise. Sur l’instance existante : https://revetement-dz.shares.zrok.io/

La PWA peut être installée depuis le menu du navigateur lorsque celui-ci le propose. Une PWA et l’application Android native sont deux clients différents.

## Serveur Windows — mise à jour

La mise à jour du serveur doit être effectuée par l’administrateur du PC qui héberge REVÊTEMENT.

1. Créez et vérifiez une sauvegarde de la base SQLite et des fichiers téléversés.
2. Téléchargez `Revetement-Server-1.4.4.zip` depuis la release v1.4.4 et vérifiez son SHA-256.
3. Extrayez l’archive dans un dossier temporaire. Elle contient le dossier `revetement-server-update`.
4. Ouvrez PowerShell avec les droits nécessaires pour gérer la tâche planifiée du serveur.
5. Exécutez :

```powershell
.\revetement-server-update\deploy\windows\update-server.ps1 -AppRoot "C:\Apps\REVETEMENT-NEW"
```

Le script vérifie les fichiers requis et la tâche planifiée, sauvegarde l’application et le dossier de données, remplace le bundle serveur, redémarre le service et attend une réponse HTTP 200 sur `/api/health`.

Le script conserve le fichier `.env` et ne lance aucune réinitialisation de données. Conservez la sauvegarde créée jusqu’à validation complète par l’administrateur.

## Après installation

Vérifiez au minimum :

- `GET /api/health` retourne HTTP 200 et la version attendue.
- La page de connexion s’affiche.
- Un compte existant peut se connecter.
- Les sociétés, utilisateurs et données métier attendus sont présents.
- Les fonctions de sauvegarde sont accessibles à l’administrateur.

## Limites connues

- La récupération automatique de mot de passe par e-mail n’est pas annoncée comme disponible ; le flux actuel renvoie vers l’administrateur de l’entreprise.
- Les paramètres comptables et fiscaux algériens doivent recevoir une validation formelle d’un expert-comptable avant leur utilisation pour des déclarations officielles.
- Les localisations France, Belgique, Canada, Royaume-Uni et États-Unis ne doivent pas être considérées comme des localisations réglementaires complètes tant que leur implémentation et leur validation ne sont pas terminées.
- L’installation d’un client ne remplace pas une sauvegarde du serveur.
