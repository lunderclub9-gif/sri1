# REVÊTEMENT ERP — Notes de version v1.2.0

**Date :** 23 décembre 2026  
**Version applicative :** 1.2.0 (Android `versionCode` 120)  
**Dépôt :** `lunderclub9-gif/revatemnt`

Cette version rassemble en une seule publication :

| Composant | Fichier | Description |
|---|---|---|
| Lanceur de bureau Windows | `Revetement-Setup-1.2.0.exe` | Application Tauri v2 (installateur NSIS x64 en français, installation pour l'utilisateur courant, WebView2) qui se connecte au serveur central. **Ne contient pas le serveur.** |
| Compagnon Android | `Revetement-Android-1.2.0.apk` | Application Kotlin / Jetpack Compose signée (`dz.revetement.companion`, Android 8.0 / API 26 minimum, `versionCode` 120). |
| Instructions d'installation | `INSTALLATION_FR.md` | Procédure détaillée serveur, Windows et Android. |
| Empreintes SHA-256 | `SHA256SUMS.txt` | Sommes de contrôle des fichiers publiés. |

## Architecture et fonctionnement

REVÊTEMENT utilise un serveur central Node.js + SQLite qui reste hébergé sur le PC Windows principal de l'entreprise. Le serveur et les données métier ne sont pas contenus dans les installateurs.

Le lanceur Windows est un client léger Tauri qui ouvre l'ERP hébergé sur le serveur central. Au premier démarrage, l'adresse actuellement configurée est préremplie :
`https://revetement-dz.shares.zrok.io`
Cette adresse reste modifiable dans l'écran de connexion.

Le lien distant passe par le partage zrok actif sur le PC serveur. Pour que l'accès distant fonctionne, ce PC doit être allumé, connecté à Internet, et le serveur ainsi que le partage zrok doivent fonctionner. Une coupure du PC ou d'Internet rend temporairement le serveur inaccessible depuis l'extérieur.

## Nouveautés et corrections

### Serveur ERP et interface web
- Serveur Express + TypeScript avec base SQLite intégrée (`node:sqlite`), migrations additives et données conservées dans `C:\RevetementData` (Windows).
- Interface web complète (React 19, Vite 8, PWA installable) : tableau de bord, projets et chantiers, CRM, finance (montants en unités entières, TVA, paiements partiels), stock, planning et tâches, RH, véhicules, documents versionnés, rapports et exports Excel/CSV, administration, sauvegardes et restauration.
- API compatible avec les clients bureau et Android : `/api/health`, `/api/auth/*`, `/api/tasks`, `/api/notes`, `/api/calendar`, `/api/notifications`, déduplication des écritures hors ligne par en-tête `Idempotency-Key`.
- Sécurité : authentification par session (cookie `HttpOnly` / jeton `Bearer` pour le compagnon), hachage scrypt, RBAC serveur, révocation d'appareils, en-têtes de sécurité, port `3000` limité à l'écoute locale derrière le reverse proxy HTTPS.
- Accès public via zrok : les requêtes API et documents des clients web, bureau et Android contournent explicitement la page interstitielle du partage zrok.

### Lanceur Windows (Tauri v2)
- Installateur NSIS en français, mode `currentUser` (aucun droit administrateur requis), WebView2 amorcé automatiquement si absent.
- Écran de configuration du serveur avec test réel de `/api/health`, mémorisation de l'adresse et reconnexion automatique.
- Adresse de production préremplie (`https://revetement-dz.shares.zrok.io`), modifiable si le lien public change.
- Aucun secret, jeton zrok, mot de passe ou fichier `.env` n'est embarqué dans l'installateur ; l'application est un client léger adapté à un poste 4 Go RAM.
- L'installateur n'est pas signé Authenticode ; Windows SmartScreen peut afficher un avertissement. Vérifiez l'empreinte SHA-256 avant de l'exécuter.

### Compagnon Android
- Application native signée `dz.revetement.companion` 1.2.0 (`versionCode` 120), session chiffrée via Android Keystore (`EncryptedSharedPreferences`).
- File d'envoi hors ligne persistante et idempotente pour les notes, tâches et événements d'agenda ; les opérations financières, stocks, approbations et administration restent strictement en ligne.
- Adresse de production préremplie et en-tête `skip_zrok_interstitial` pour un accès fiable via le partage zrok.
- Correctifs de cette version :
  - demande de l'autorisation système `POST_NOTIFICATIONS` sur Android 13+ pour les rappels WorkManager ;
  - reprise automatique de l'envoi de la file hors ligne (y compris après redémarrage de l'application) lors de l'actualisation ;
  - une réponse HTTP `409` n'est plus considérée comme une synchronisation réussie ;
  - interdiction de produire un APK release non signé si les variables de signature sont absentes ;
  - vérification de l'identité du paquet, de la version, de l'absence de `debuggable`, de la signature et de l'empreinte du certificat avant publication.

L'application native Android n'est pas une copie intégrale de tous les modules ERP du client web. Pour accéder à l'interface mobile ERP complète (modules disponibles selon les droits du compte), ouvrez également l'adresse publique du serveur dans le navigateur du téléphone et utilisez l'option d'installation PWA si souhaité.

## Prérequis

- **Serveur** : Node.js 22 LTS ou supérieur ; accès HTTPS public via Caddy ou tunnel inverse (zrok). Port `3000` non exposé sur Internet.
- **Windows** : Windows 10/11 64 bits ; WebView2 (installé automatiquement par l'installateur si nécessaire).
- **Android** : Android 8.0+ ; autorisation ponctuelle « Installer des applications inconnues » pour l'installation manuelle de l'APK.

## Installation rapide

1. Téléchargez depuis les assets de la release : `Revetement-Setup-1.2.0.exe` et/ou `Revetement-Android-1.2.0.apk`, ainsi que `SHA256SUMS.txt` et `INSTALLATION_FR.md`.
2. Vérifiez les empreintes SHA-256 (voir `INSTALLATION_FR.md`).
3. **Windows** : exécutez `Revetement-Setup-1.2.0.exe`, vérifiez l'adresse préremplie `https://revetement-dz.shares.zrok.io`, testez la connexion puis ouvrez l'ERP et connectez-vous.
4. **Android** : installez `Revetement-Android-1.2.0.apk`, vérifiez l'adresse préremplie, acceptez les notifications si proposé, puis connectez-vous.
5. **Serveur** : s'il n'est pas déjà installé, déployez-le depuis le dépôt avec `deploy/windows/install-server.ps1` (voir `INSTALLATION_FR.md` et `docs/DEPLOYMENT_WINDOWS_FR.md`). Le lanceur Windows n'installe pas le serveur.

## Vérifications effectuées

- `npm run lint` : réussi.
- `npm test` : **43 tests réussis, 0 échec, 0 ignoré** (serveur, sécurité, finance, RBAC, synchronisation, sauvegardes, installation propre, Excel).
- `npm run build` : réussi (interface web + `dist/server.mjs`).
- `npm audit --omit=dev` : 0 vulnérabilité de production ; 4 alertes modérées limitées aux dépendances de développement.
- **Android** : **2 tests unitaires JVM réussis, 0 échec, 0 ignoré** (`SyncQueueTest` : persistance de la file hors ligne, rejet des opérations stock/paiement hors ligne) ; APK release signé et vérifié avec `apksigner` et `aapt2` (paquet `dz.revetement.companion`, `versionCode` 120, `versionName` 1.2.0, non debuggable, certificat de signature contrôlé).
- **Windows** : installateur NSIS compilé et contrôlé (taille, nom, empreinte SHA-256) ; installation, lancement, réinstallation et désinstallation vérifiés sur un poste Windows 11 x64.
- **Binaires** : analyse de l'installateur, de l'exécutable installé et de l'APK — aucun secret, jeton zrok, mot de passe ni clé privée embarqué.
- **Compatibilité** : contrats d'API serveur/client vérifiés par les tests automatisés et par revue de code (authentification, session expirée, notifications, file hors ligne, idempotence) ; serveur de production existant (`https://revetement-dz.shares.zrok.io`) vérifié sans modification.

## Limites connues et points restant à valider sur votre matériel

- **Le lanceur Windows n'installe pas le serveur** : celui-ci reste déployé séparément via `deploy/windows/install-server.ps1` sur la machine serveur. Les données existantes (`C:\RevetementData`, `.env`, sauvegardes, uploads) sont conservées.
- **Tests sur appareil Android physique non exécutés** dans l'environnement de préparation (aucun téléphone ni émulateur disponible) : l'installation réelle, la connexion, l'affichage des notifications système, le mode hors ligne et la mise à jour par-dessus une version antérieure sont à confirmer sur un appareil de l'entreprise.
- **Installation et désinstallation Windows à revalider sur le poste cible** après téléchargement, même si elles ont été vérifiées sur un poste Windows 11 x64 lors de la préparation.
- **Pas de publication Google Play** : l'APK est destiné à une installation manuelle (sideload). Toute mise à jour Android doit être signée avec la même clé de release.
- **Installateur Windows non signé Authenticode** : SmartScreen peut afficher un avertissement lors du premier lancement ; vérifiez l'empreinte SHA-256 avant d'exécuter le fichier.
- La désinstallation Windows supprime l'application, le raccourci et l'entrée « Applications installées » ; une clé de registre mineure (`HKCU\Software\revetement`) peut subsister.
- Le compagnon Android couvre un périmètre léger (connexion, tâches, notes terrain hors ligne, alertes non lues, rappels) ; l'ERP web complet reste accessible depuis le navigateur mobile/PWA.
- La stabilité du lien zrok dépend du partage et de la disponibilité du service zrok. Si son URL change, mettez à jour l'adresse enregistrée dans les clients.

## Empreinte du certificat de signature Android

- **SHA-256** : `3B:42:9A:0A:A7:BE:37:D6:A6:C3:90:C2:02:5C:BE:60:C8:DD:C6:AD:5D:57:0B:99:EC:7A:5E:7F:76:23:6D:9C`

Toute mise à jour de l'application Android doit être signée avec la même clé de release. Consultez `INSTALLATION_FR.md` avant toute installation ou mise à jour.
