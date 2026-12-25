# REVÊTEMENT ERP v1.2.0 — Guide d'installation (FR)

## Avant de commencer

REVÊTEMENT est composé de trois éléments distincts :

1. **Serveur central** : Node.js + SQLite, installé sur le PC principal de l'entreprise. Les données sont conservées dans `C:\RevetementData`.
2. **Client Windows** : le fichier `Revetement-Setup-1.2.0.exe`. Il ouvre l'ERP hébergé par le serveur ; il n'installe pas le serveur.
3. **Compagnon Android** : le fichier `Revetement-Android-1.2.0.apk`. Il se connecte au même serveur.

Le serveur de l'installation actuelle est accessible par :
`https://revetement-dz.shares.zrok.io`

Le PC principal doit rester allumé, connecté à Internet, et le serveur ainsi que le partage zrok doivent être actifs pour permettre les connexions distantes.

## 1. Vérifier les téléchargements

Téléchargez les fichiers depuis les assets de la release :

- `Revetement-Setup-1.2.0.exe`
- `Revetement-Android-1.2.0.apk`
- `INSTALLATION_FR.md`
- `SHA256SUMS.txt`

Sur Windows, ouvrez PowerShell dans le dossier de téléchargement :

```powershell
Get-FileHash -Algorithm SHA256 .\Revetement-Setup-1.2.0.exe
Get-FileHash -Algorithm SHA256 .\Revetement-Android-1.2.0.apk
Get-Content .\SHA256SUMS.txt
```

Comparez chaque empreinte calculée à la ligne correspondante de `SHA256SUMS.txt`. N'installez pas un fichier dont l'empreinte ne correspond pas.

Sous Linux, macOS ou Git Bash :

```bash
sha256sum -c SHA256SUMS.txt
```

Vérification optionnelle de la signature Android (avec Android SDK) :

```bash
apksigner verify --verbose --print-certs Revetement-Android-1.2.0.apk
```

L'empreinte SHA-256 du certificat doit être :

`3B:42:9A:0A:A7:BE:37:D6:A6:C3:90:C2:02:5C:BE:60:C8:DD:C6:AD:5D:57:0B:99:EC:7A:5E:7F:76:23:6D:9C`

## 2. Serveur central (si non déjà installé)

### Prérequis

- Windows 11 64 bits (ou Linux avec Node.js 22+).
- **Node.js 22 LTS** installé (`node -v` doit afficher `v22.x` ou plus récent).
- Sources du dépôt `revatemnt` présentes sur la machine serveur (version `v1.2.0` ou ultérieure).
- Sauvegarde préalable de `C:\RevetementData` avant toute mise à jour.

### Installation / mise à jour

Ouvrir PowerShell **en tant qu'administrateur** à la racine du dépôt :

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\deploy\windows\install-server.ps1 -Port 3000 -DataDir "C:\RevetementData" -AllowedOrigins "https://revetement-dz.shares.zrok.io"
```

Remplacez `-AllowedOrigins` par l'adresse HTTPS publique réellement utilisée (ou laissez vide si vous gérez les origines autrement).

Le script :

1. installe les dépendances et compile l'application (`dist/server.mjs` + interface web) ;
2. crée `C:\RevetementData` (`backups`, `uploads`, `logs`) **sans supprimer les données existantes** ;
3. **conserve** le fichier `.env` existant (et le secret de session) ; s'il est absent, il en génère un sans afficher les secrets ;
4. n'ouvre **aucun** port public pour `TCP 3000` (écoute limitée à `127.0.0.1` en mode sécurisé) ;
5. enregistre la tâche planifiée `RevetementERPServer` (démarrage automatique et relance) puis démarre le serveur.

Vérification locale :

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health
```

La réponse doit contenir `"service":"revetement-erp"` et `"status":"ok"`.

> **Sécurité :** ne jamais exposer `TCP 3000` sur Internet. L'accès distant passe uniquement par le reverse proxy HTTPS (Caddy) ou le tunnel zrok existant (`https://revetement-dz.shares.zrok.io`). Ne jamais placer de jeton zrok, de mot de passe ou de fichier `.env` dans le dépôt ou dans un livrable.

Pour une nouvelle machine, suivre également `docs/DEPLOYMENT_WINDOWS_FR.md` (pare-feu, HTTPS, sauvegardes).

## 3. Installer le client Windows

1. Vérifiez l'empreinte SHA-256 de `Revetement-Setup-1.2.0.exe` (section 1).
2. Double-cliquez sur `Revetement-Setup-1.2.0.exe`.
   - L'installateur NSIS en français installe le client pour l'utilisateur Windows courant (aucun droit administrateur requis).
   - Si WebView2 est absent, le bootstrapper de l'installateur peut devoir le télécharger depuis Internet.
   - Si SmartScreen affiche un avertissement (installateur non signé Authenticode), cliquez sur « Informations complémentaires » puis « Exécuter quand même » après avoir vérifié l'empreinte.
3. Ouvrez **REVÊTEMENT ERP** depuis le menu Démarrer.
4. L'écran de connexion doit proposer l'adresse par défaut :
   `https://revetement-dz.shares.zrok.io`
5. Cliquez sur **Tester** : le message de connexion réussie confirme que `/api/health` répond correctement.
6. Cliquez sur **Ouvrir l'ERP** puis connectez-vous avec votre compte REVÊTEMENT.

Vous pouvez remplacer l'adresse du serveur dans cet écran si le lien public change ou si vous utilisez un autre serveur HTTPS/LAN. En réseau local uniquement, une adresse HTTP locale peut être utilisée ; pour tout accès distant, utilisez HTTPS.

### Mise à jour / désinstallation

Pour mettre à jour le client Windows, exécutez le nouvel installateur : les réglages locaux du lanceur (adresse du serveur) sont conservés et les données métier restent sur le serveur.

Pour le désinstaller, utilisez **Paramètres Windows → Applications → Applications installées → REVÊTEMENT ERP → Désinstaller**. La désinstallation du client supprime l'application, le raccourci et l'entrée « Applications installées » (une clé de registre mineure `HKCU\Software\revetement` peut subsister) ; elle ne supprime ni le serveur, ni les données dans `C:\RevetementData`, ni les données du compte utilisateur.

## 4. Installer le compagnon Android

1. Vérifiez l'empreinte SHA-256 de `Revetement-Android-1.2.0.apk` (section 1).
2. Transférez l'APK sur le téléphone ou la tablette (câble USB, partage de fichiers, etc.).
3. Ouvrez le fichier APK.
4. Si Android le demande, autorisez temporairement l'installation d'applications inconnues pour le navigateur ou le gestionnaire de fichiers utilisé.
5. Installez **REVÊTEMENT Compagnon** (paquet `dz.revetement.companion`, version 1.2.0, `versionCode` 120).
6. Au premier démarrage, l'adresse `https://revetement-dz.shares.zrok.io` doit être préremplie. Vérifiez-la puis appuyez sur **Vérifier et enregistrer**.
   - En réseau local, seules les adresses `localhost`, `127.0.0.1` et `10.0.2.2` acceptent HTTP ; pour toute autre adresse, utilisez HTTPS.
7. Connectez-vous avec votre compte ERP.
8. Sur Android 13 ou ultérieur, autorisez les notifications pour recevoir les rappels du compagnon.

Le compagnon Android offre les fonctions natives prévues pour les tâches, notes terrain avec file d'attente hors ligne et notifications/rappels. Les autres modules mobiles ERP restent accessibles par l'interface web/PWA du serveur, selon les permissions du compte.

### Mise à jour Android

Installez le nouvel APK par-dessus l'ancien. Android acceptera la mise à jour uniquement si elle est signée avec la même clé de signature que la version installée (empreinte SHA-256 du certificat ci-dessus). Ne désinstallez pas l'application précédente sauf si vous acceptez de perdre ses données locales (file hors ligne et session chiffrée).

## 5. Dépannage

| Problème | Vérification |
|---|---|
| Serveur inaccessible | Vérifiez que le PC serveur est allumé, que son accès Internet fonctionne et que `/api/health` répond localement et publiquement. |
| Le lien zrok ne fonctionne plus | Vérifiez que le partage zrok est actif. Si l'URL a changé, modifiez l'adresse dans le client Windows ou Android. |
| Le client affiche un serveur différent | Vérifiez l'adresse enregistrée dans l'écran de connexion. |
| Session expirée | Connectez-vous à nouveau avec votre compte. |
| Notifications Android absentes | Vérifiez l'autorisation Notifications dans les paramètres Android de l'application, puis actualisez l'application. |
| Installation Android refusée par-dessus l'ancienne version | L'APK doit provenir de la même clé de signature ; ne désinstallez l'ancienne version que si aucune donnée locale ne doit être conservée. |
| APK refusé à l'installation | Vérifiez l'autorisation « Installer des applications inconnues » et l'empreinte SHA-256 du fichier. |
| Serveur ne redémarre pas après mise à jour | Consultez `C:\RevetementData\logs\server.log` et restaurez la sauvegarde si nécessaire (`docs/BACKUP_RESTORE.md`). |

## 6. Fichiers de référence

- `docs/ARCHITECTURE.md` — architecture technique.
- `docs/DEPLOYMENT_WINDOWS_FR.md` — déploiement serveur sécurisé et accès distant HTTPS.
- `docs/BACKUP_RESTORE.md` — sauvegarde et restauration.
- `docs/USER_GUIDE_FR.md` et `docs/ADMIN_GUIDE_FR.md` — prise en main utilisateur et administration.
