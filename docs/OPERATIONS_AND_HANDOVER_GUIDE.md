# REVÊTEMENT — Guide d’exploitation, d’installation et de reprise

> **Document de transfert technique (runbook / handover).**  
> Objectif : permettre à un futur administrateur ou agent technique de comprendre l’architecture réelle, retrouver les composants, démarrer le serveur, vérifier son état, publier une nouvelle version, sauvegarder les données et remplacer ultérieurement l’infrastructure sans repartir de zéro.

- Dépôt : [lunderclub9-gif/sri1](https://github.com/lunderclub9-gif/sri1)
- Branche de référence : `main`
- Version de référence du code examiné : **v1.4.3** (commit `b8b5d4b466d2161eeadce17664b3820acce12d09`). Les paramètres d’exploitation historiques ci-dessous doivent être revérifiés sur le serveur avant toute reprise.
- Date de référence : **29 décembre 2026**
- Langue principale de l’interface : français
- Plateformes : Windows x64 et Android

---

## 0. Lire ceci avant toute intervention

Ce guide distingue volontairement trois catégories :

1. **Implémenté dans le dépôt** : vérifiable dans le code et les scripts versionnés.
2. **Configuration observée pendant le déploiement** : éléments relevés pendant les opérations réelles, mais qui peuvent changer.
3. **Option documentée / cible recommandée** : procédure disponible dans le dépôt, mais dont l’installation effective doit être vérifiée sur le serveur avant de la considérer active.

Ne jamais confondre une configuration décrite avec une configuration réellement installée.

### Règles de sécurité non négociables

- Ne jamais supprimer ou réinitialiser le dossier de données pour résoudre un problème de démarrage.
- Ne jamais remplacer une base SQLite sans sauvegarde vérifiée.
- Ne jamais publier de mots de passe, jetons zrok, clés privées, fichiers keystore, secrets GitHub ou fichiers `.env`.
- Ne jamais exposer directement le port Node.js 3000, le fichier SQLite, SMB, RDP ou un partage de fichiers sur Internet.
- Ne jamais changer la clé de signature Android sans procédure de rotation explicitement approuvée. Une nouvelle clé peut empêcher la mise à jour de l’application déjà installée.
- Ne jamais déclarer une opération réussie sans vérifier le résultat réel.

---

## 1. Vue d’ensemble du produit

REVÊTEMENT est une application de gestion ERP destinée notamment aux activités de traitement de surface et de revêtement industriel : peinture, sablage, ponçage, résine et époxy.

Le système est organisé autour d’un **serveur central** qui expose une API Express et conserve les données de l’entreprise dans une base SQLite. Les clients Windows et Android se connectent à cette API.

### Architecture logique

```text
                  Internet / réseau local
                           |
                HTTPS / URL publique
                           |
              Tunnel zrok ou reverse proxy
                           |
                 PC Windows du serveur
                           |
              Node.js 22+ / Express API
                           |
                  SQLite + fichiers
                 /        |        \
                /         |         \
       Windows Tauri   Android natif   Navigateur/PWA
       ERP bureau      Kotlin/Compose  interface web
```

### Composants et technologies

| Couche | Technologie | Rôle |
|---|---|---|
| Interface web | React 19 + TypeScript | Interface ERP |
| Styles | Tailwind CSS v4 | Design et mise en page |
| Graphiques | Recharts | Graphiques et indicateurs |
| API | Express 4 | Authentification, règles métier et accès aux données |
| Runtime | Node.js 22+ | Exécution du serveur |
| Base principale actuelle | SQLite intégré via `node:sqlite` | Données métier persistantes |
| Client Windows | Tauri v2 + Rust | Application bureau installable |
| Client Android | Kotlin + Jetpack Compose | Application Android native compagnon |
| Tâches planifiées côté application | Scheduler Node.js | Rappels et contrôles périodiques |
| Synchronisation Android | Outbox locale + API + WorkManager | Mise en file hors ligne pour les opérations autorisées |
| Publication | GitHub Actions | Construction et publication des installateurs |

**Important :** le client Android est une application native Kotlin/Jetpack Compose, et non une simple page WebView. Il s’agit toutefois d’un compagnon mobile avec un périmètre fonctionnel spécifique ; ne pas le présenter comme ayant automatiquement toutes les fonctions du client ERP Windows.

Le dépôt contient aussi une PWA et des migrations Supabase. Leur présence ne signifie pas que Supabase est la base actuellement utilisée.

---

## 2. Déploiement réellement utilisé et options

### 2.1 Configuration Windows observée

Pendant les opérations de mise en service, les éléments suivants ont été utilisés ou observés :

- PC serveur : Windows 11.
- Adresse LAN observée : `192.168.1.35` (adresse susceptible de changer).
- Port local de l’application : `3000`.
- Répertoire de projet observé dans les commandes de diagnostic : `C:\REVETEMENT-Server`.
- URL publique observée dans l’application Android :  
  `https://revetement-dz.shares.zrok.io`.
- Technologie de tunnel utilisée : **zrok**, partage public HTTPS vers le serveur local.

Ces valeurs sont des repères historiques, pas des constantes à coder en dur. Vérifier l’adresse LAN, le répertoire et le statut du tunnel sur le PC avant toute intervention.

### 2.2 Commande zrok utilisée

La commande de partage public utilisée pendant la configuration était de la forme :

```powershell
$Zrok = "$env:USERPROFILE\bin\zrok2.exe"

& $Zrok share public "http://127.0.0.1:3000" --name-selection "public:revetement-dz"
```

URL publique observée :

```text
https://revetement-dz.shares.zrok.io
```

Le tunnel zrok est un composant distinct du serveur Node.js :

- Node.js peut fonctionner alors que zrok est arrêté.
- zrok peut être lancé alors que Node.js ne répond pas.
- L’accès public ne fonctionne que si les deux couches sont disponibles et que le partage zrok est correctement configuré.

Le binaire, l’authentification zrok et les éventuels jetons ne sont pas stockés dans Git. Ne jamais les ajouter au dépôt. Les procédures exactes d’installation/activation du compte zrok doivent être conservées dans un coffre de secrets de l’administrateur, pas dans ce document.

### 2.3 Caddy : option alternative documentée, pas preuve d’installation

Le dépôt contient `deploy/windows/Caddyfile` et `docs/DEPLOYMENT_WINDOWS_FR.md`. Ils décrivent une architecture alternative :

```text
Internet -> routeur TCP 443 -> Caddy HTTPS -> 127.0.0.1:3000
```

Cette configuration est une option documentée. Ne pas supposer que Caddy, le DNS/DDNS, les redirections du routeur ou les certificats TLS sont installés sur le PC actuel. Vérifier les tâches Windows et les processus avant de migrer de zrok vers Caddy.

Ne pas faire fonctionner simultanément plusieurs proxys/tunnels sans plan explicite.

---

## 3. Structure du dépôt : où chercher

| Chemin | Contenu |
|---|---|
| `server.ts` | Point d’entrée Express, API, fichiers statiques et démarrage du scheduler |
| `server/auth.ts` | Authentification, sessions et contrôle d’accès |
| `server/db.ts` | Initialisation SQLite, schéma et migrations locales |
| `server/security.ts` | CORS, limitation de débit, proxy de confiance et sécurité HTTP |
| `server/monitor.ts` | Rappels périodiques et sauvegardes automatiques |
| `server/routes/` | Routes API par domaine fonctionnel |
| `src/App.tsx` | Coquille de l’interface et navigation |
| `src/components/modules/` | Modules ERP |
| `src/domain/` | Règles métier et tests unitaires |
| `src/api/client.ts` | Client API côté interface |
| `src-tauri/` | Configuration et code du client Windows Tauri |
| `android/` | Projet Android natif Kotlin/Compose |
| `deploy/windows/install-server.ps1` | Préparation du serveur Windows |
| `deploy/windows/start-server.ps1` | Démarrage, protection contre les instances multiples et relance |
| `deploy/windows/Caddyfile` | Exemple de reverse proxy HTTPS Caddy |
| `deploy/windows/backup-offsite.ps1` | Copie de sauvegardes vers une destination externe |
| `docs/BACKUP_RESTORE.md` | Procédure de sauvegarde/restauration |
| `docs/ADMIN_GUIDE_FR.md` | Guide administrateur |
| `docs/USER_GUIDE_FR.md` | Guide utilisateur |
| `.github/workflows/ci.yml` | Vérifications automatiques |
| `.github/workflows/release.yml` | Construction et publication Windows + Android |

---

## 4. Données persistantes et base de données

### 4.1 SQLite — mode actuel par défaut

Le serveur utilise le module natif Node.js `node:sqlite`. En configuration standard, les données sont stockées sous le dossier de données :

```text
<data-dir>\
  revetement.sqlite
  uploads\
  backups\
  logs\
```

Le script d’installation Windows versionné utilise par défaut :

```text
C:\RevetementData
```

Il est possible de choisir un autre chemin via `REVETEMENT_DATA_DIR`. **Le chemin réellement utilisé par une installation existante doit être lu dans son fichier `.env` local ou dans la configuration du processus ; ne pas supposer qu’il correspond au défaut.**

La base SQLite et les fichiers téléversés forment ensemble les données critiques. Copier uniquement le fichier `.sqlite` ne suffit pas si l’entreprise a téléversé des documents.

### 4.2 Supabase

Les migrations PostgreSQL existent dans `supabase/migrations/` et un script de migration existe dans `server/scripts/migrate-sqlite-to-supabase.ts`.

Cela représente une voie de migration préparée, pas une preuve que le serveur courant utilise Supabase. Le mode local SQLite reste le mode par défaut lorsque les variables Supabase requises ne sont pas définies.

Ne jamais basculer de SQLite vers Supabase en changeant simplement une URL. Une migration réelle exige :
1. sauvegarde vérifiée ;
2. déploiement et configuration sécurisée de Supabase ;
3. application des migrations dans l’ordre ;
4. migration des données ;
5. vérification des comptes, pièces jointes, permissions et relations ;
6. tests de cohérence ;
7. plan de retour arrière.

---

## 5. Variables d’environnement et secrets

Le modèle de configuration est `.env.example`. Le fichier de production `.env` est local et ne doit pas être versionné.

Variables principales :

| Variable | Fonction |
|---|---|
| `NODE_ENV` | `production` pour le serveur installé |
| `REVETEMENT_HOST` | Adresse d’écoute, normalement `127.0.0.1` derrière un proxy/tunnel local |
| `REVETEMENT_PORT` | Port HTTP local, normalement `3000` |
| `REVETEMENT_DATA_DIR` | Emplacement de la base, des uploads et sauvegardes |
| `REVETEMENT_SESSION_SECRET` | Secret de signature des sessions |
| `REVETEMENT_ALLOWED_ORIGINS` | Origines autorisées par CORS |
| `REVETEMENT_TRUST_PROXY` | Configuration du proxy de confiance |
| `REVETEMENT_COOKIE_SAMESITE` | Politique SameSite des cookies |
| `REVETEMENT_OWNER_PASSCODE` | Paramètre facultatif de bootstrap Owner, selon le code de la version |
| `SUPABASE_URL` et clés associées | Paramètres réservés au mode Supabase |

Ne jamais copier le contenu des secrets dans un ticket, une capture d’écran, une issue GitHub ou un rapport d’agent. Les secrets Android de publication sont stockés dans GitHub Actions Secrets, pas dans le dépôt.

---

## 6. Installer ou reconstruire le serveur Windows

### 6.1 Prérequis

- Windows 11 x64.
- Node.js 22 ou plus récent (Node 22 LTS est la cible documentée).
- npm fourni avec Node.js.
- PowerShell.
- Accès au dépôt et à ses dépendances.

### 6.2 Récupérer le code

Sur un nouveau serveur, cloner le dépôt dans un répertoire choisi, par exemple :

```powershell
git clone https://github.com/lunderclub9-gif/sri1.git C:\REVETEMENT-Server
Set-Location C:\REVETEMENT-Server
git checkout main
```

Pour une reprise d’installation existante, ne pas recloner par-dessus le dossier de données. Garder le code et les données dans des emplacements distincts.

### 6.3 Vérifier les versions

```powershell
node --version
npm --version
git --version
```

### 6.4 Installer le serveur via le script fourni

Depuis la racine du dépôt, ouvrir PowerShell en administrateur :

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\deploy\windows\install-server.ps1 -Port 3000 -DataDir "C:\RevetementData" -AllowedOrigins "https://revetement-dz.shares.zrok.io"
```

Le script versionné :
- vérifie la présence de Node.js ;
- installe les dépendances avec npm 10.9.9 via npx ;
- construit le bundle de production ;
- crée les répertoires de données, sauvegardes, uploads et logs ;
- crée `.env` s’il n’existe pas, avec un secret de session aléatoire non affiché ;
- enregistre et démarre la tâche planifiée Windows `RevetementERPServer` ;
- garde le port 3000 non exposé au pare-feu en mode recommandé.

Si un fichier `.env` existe déjà, le script le conserve. Il faut donc contrôler manuellement ses paramètres sans afficher ni partager les valeurs secrètes.

**Attention :** l’option `-AllowLanHttp` change l’écoute en `0.0.0.0` et ouvre le port sur le profil réseau privé. Ne pas l’utiliser pour une exposition Internet.

### 6.5 Vérifier le serveur local

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health
```

Réponse attendue : JSON avec `status: "ok"`, `service: "revetement-erp"`, le mode et un horodatage.

Cette route vérifie que l’API répond. Elle ne prouve pas à elle seule que le tunnel public, les clients, toutes les fonctions métier ou les sauvegardes sont corrects.

---

## 7. Démarrage automatique et supervision Windows

Le script `install-server.ps1` enregistre une tâche planifiée appelée :

```text
RevetementERPServer
```

Elle démarre au démarrage de Windows. Le script `start-server.ps1` :
- charge les variables locales de `.env` ;
- lance `node dist/server.mjs` ;
- empêche le lancement concurrent de plusieurs superviseurs via un mutex ;
- vérifie si le port est déjà occupé ;
- redémarre le processus après arrêt inattendu avec délai progressif ;
- écrit les journaux dans `<REVETEMENT_DATA_DIR>\logs\server.log` ;
- fait tourner le journal principal lorsqu’il dépasse 5 Mo.

Commandes de diagnostic PowerShell :

```powershell
Get-ScheduledTask -TaskName "RevetementERPServer" |
  Select-Object TaskName, State
```

```powershell
Get-CimInstance Win32_Process |
  Where-Object {
    $_.Name -eq "node.exe" -and
    $_.CommandLine -match "dist\\server.mjs|REVETEMENT-Server"
  } |
  Select-Object ProcessId, Name, CommandLine
```

```powershell
Test-NetConnection 127.0.0.1 -Port 3000
```

```powershell
Invoke-RestMethod "http://127.0.0.1:3000/api/health"
```

Pour consulter le journal, utiliser le chemin de données réellement configuré. Avec le défaut du script :

```powershell
Get-Content "C:\RevetementData\logs\server.log" -Tail 100
```

Ne pas tuer un processus Node au hasard : identifier son chemin de commande et confirmer qu’il appartient à REVÊTEMENT.

---

## 8. Démarrer et vérifier le tunnel public zrok

Le serveur local doit d’abord répondre sur `127.0.0.1:3000`.

Puis, dans une deuxième fenêtre PowerShell, lancer le partage zrok configuré sur le PC :

```powershell
$Zrok = "$env:USERPROFILE\bin\zrok2.exe"
& $Zrok share public "http://127.0.0.1:3000" --name-selection "public:revetement-dz"
```

Vérifier depuis le PC :

```powershell
Invoke-WebRequest "https://revetement-dz.shares.zrok.io/api/health" -UseBasicParsing -TimeoutSec 20
```

Vérifier ensuite depuis un téléphone en désactivant le Wi-Fi et en utilisant les données mobiles. Le test externe est important : un test depuis le PC ne prouve pas que le réseau mobile peut joindre le service.

Si l’API locale répond mais que l’URL publique ne répond pas, diagnostiquer zrok, son authentification, le partage et l’accès Internet. Ne pas réinstaller le serveur Node.js sans raison.

Le tunnel public doit rester actif pendant toute la période où l’accès distant est nécessaire. Sa persistance au redémarrage et son mode d’exécution automatique doivent être vérifiés sur la machine réelle ; ne pas supposer qu’ils sont configurés.

---

## 9. Connexion des applications clientes

### Android

- Le client est dans `android/`.
- Il est développé en Kotlin et Jetpack Compose.
- Il configure l’adresse du serveur et teste `/api/health`.
- Il utilise une session protégée par les mécanismes Android disponibles.
- Une file hors ligne idempotente couvre les notes, tâches et événements prévus par le code.
- Les opérations sensibles telles que paiements, approbations et mouvements de stock exigent une confirmation en ligne.

Adresse publique observée pendant le test :

```text
https://revetement-dz.shares.zrok.io
```

### Windows

- Le projet Tauri v2 est dans `src-tauri/`.
- Le client Windows utilise l’API du serveur.
- L’installateur officiel est généré par GitHub Actions.
- L’adresse du serveur et la session doivent être vérifiées dans l’application installée.

### PWA / navigateur

La partie React peut également être servie comme application web installable. Une PWA n’est pas identique au client Windows Tauri ni à l’application Android native.

---

## 10. Tests avant toute mise à jour

Depuis la racine du dépôt :

```powershell
npm ci
npm run lint
npm test
npm run build
```

Rôles :
- `npm ci` : installation reproductible depuis le lockfile ;
- `npm run lint` : vérification TypeScript ;
- `npm test` : tests de règles métier, synchronisation, sécurité et intégration ;
- `npm run build` : build frontend et bundle serveur.

Pour le client Android, la CI exécute les tests Gradle. Une compilation réussie ne remplace pas un test réel sur appareil.

Ne jamais exécuter des tests destructifs sur la base de production. Utiliser une base de test isolée.

---

## 11. Publication officielle Windows et Android via GitHub

Le workflow est :

```text
.github/workflows/release.yml
```

Il vérifie la cohérence des versions entre :
- `package.json` ;
- `src-tauri/tauri.conf.json` ;
- `src-tauri/Cargo.toml` ;
- `android/app/build.gradle.kts`.

Puis il :
1. construit l’installateur Windows NSIS x64 ;
2. exécute les tests Android ;
3. vérifie les secrets de signature Android ;
4. vérifie le keystore, l’alias, le certificat approuvé et le mot de passe de clé ;
5. construit et vérifie l’APK signé ;
6. calcule les sommes SHA-256 ;
7. publie un GitHub Release contenant les deux applications et le document d’installation.

### Secrets GitHub Actions nécessaires

Les noms attendus dans le workflow sont :

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Ne jamais écrire leurs valeurs dans un fichier versionné. Ne jamais demander à un agent de les imprimer. La clé de signature doit rester stable pour les mises à jour de l’application Android.

### Procédure pour une nouvelle version

1. Créer une branche de travail.
2. Modifier les sources et les tests nécessaires.
3. Mettre à jour de façon cohérente les quatre numéros de version.
4. Exécuter les tests et builds.
5. Ouvrir et faire relire une Pull Request.
6. Fusionner dans `main` selon la politique du dépôt.
7. Vérifier GitHub Actions.
8. Pour la première publication de la version, le workflow sur `main` prépare automatiquement la publication si le tag correspondant n’existe pas ; un lancement manuel depuis `main` est aussi prévu.
9. Vérifier la présence réelle du tag et du Release.
10. Vérifier que les deux fichiers sont attachés et télécharger les assets pour les contrôler.
11. Conserver les sommes SHA-256 et les notes de version.

Ne pas déclarer une release terminée sur la seule base d’un workflow vert : vérifier la page Releases et ses fichiers.

Liens :
- [Actions](https://github.com/lunderclub9-gif/sri1/actions)
- [Workflow de release](https://github.com/lunderclub9-gif/sri1/actions/workflows/release.yml)
- [Releases](https://github.com/lunderclub9-gif/sri1/releases)

---

## 12. Release historique documentée : v1.2.0

Les assets ci-dessous sont une référence historique de `v1.2.0`, et ne doivent pas être présentés comme les livrables de la version `v1.4.3`. Vérifier la page Releases du dépôt `sri1` pour confirmer la disponibilité des artefacts correspondant à la version actuellement examinée.

Assets publiés :

| Fichier | Taille publiée | SHA-256 |
|---|---:|---|
| `Revetement-Setup-1.2.0.exe` | 3,798,724 octets | `3ba6279c2b745a8b480ff9963cd432b6718d921a930d31d48cd62cc64b7b0735` |
| `Revetement-Android-1.2.0.apk` | 1,846,108 octets | `9469a6104ea88aae2e7eec5c219b189c7f43f4611e45d722525cec0b9f04fdf6` |

Autres assets :
- `INSTALLATION_FR.md`
- `SHA256SUMS.txt`

Page officielle : [REVÊTEMENT ERP v1.2.0](https://github.com/lunderclub9-gif/sri1/releases/tag/v1.2.0)

Ces informations prouvent que les fichiers ont été publiés. Elles ne prouvent pas à elles seules que l’installation et les workflows réels ont été validés sur tous les appareils. Les tests d’installation et d’usage réel doivent rester consignés séparément.

---

## 13. Sauvegarde et restauration

La procédure détaillée se trouve dans [BACKUP_RESTORE.md](BACKUP_RESTORE.md).

Une sauvegarde complète doit couvrir :
- la base SQLite ;
- les fichiers téléversés ;
- le manifeste d’intégrité et les empreintes SHA-256.

Procédure générale :
1. Ouvrir Administration → Sauvegardes.
2. Créer une sauvegarde.
3. Vérifier son intégrité.
4. Copier périodiquement les sauvegardes vers un support distinct.
5. Tester la restauration dans un environnement contrôlé.

Le script de copie externe est :

```powershell
.\deploy\windows\backup-offsite.ps1 -SourceDir "C:\RevetementData\backups" -DestinationDir "D:\Backups\Revetement"
```

Adapter les chemins à la configuration réelle. Une copie vers le même disque physique ne protège pas contre la panne de ce disque.

Avant une mise à jour du serveur :
- vérifier qu’une sauvegarde récente existe ;
- vérifier la base et les fichiers joints ;
- conserver une copie hors du dossier de déploiement ;
- ne pas supprimer les anciennes sauvegardes avant validation.

---

## 14. Procédure de mise à jour du serveur existant

1. Prévenir les utilisateurs d’une courte maintenance.
2. Vérifier la santé locale de l’API et la tâche planifiée.
3. Créer et vérifier une sauvegarde complète.
4. Noter le commit actuellement déployé (`git rev-parse HEAD` si le dossier est un clone Git).
5. Récupérer la version approuvée depuis `main` ; ne pas déployer une branche de travail non validée.
6. Installer les dépendances selon le lockfile.
7. Exécuter lint, tests et build.
8. Redémarrer proprement la tâche serveur selon la procédure validée.
9. Vérifier `/api/health` localement.
10. Vérifier l’URL publique zrok ou le reverse proxy.
11. Vérifier les connexions Windows et Android.
12. Contrôler les journaux et les opérations métier essentielles.
13. En cas d’échec, arrêter la procédure et appliquer le plan de restauration ; ne pas écraser les données avec une ancienne base sans analyser les écritures intervenues depuis la sauvegarde.

Le code et les données doivent rester séparés. Une mise à jour du code ne doit pas effacer `C:\RevetementData`.

---

## 15. Migration vers un autre PC ou un autre serveur

Pour déplacer le serveur vers une autre machine :

1. Installer Windows/Node.js 22+ ou préparer une plateforme compatible.
2. Cloner le dépôt à un emplacement propre.
3. Installer et construire le code.
4. Créer une sauvegarde complète sur l’ancien serveur.
5. Copier la base, les uploads et les sauvegardes vers le nouvel emplacement.
6. Restaurer les données selon la procédure officielle.
7. Recréer les variables d’environnement localement ; générer un nouveau secret de session uniquement dans le cadre d’une migration contrôlée et prévoir la reconnexion des clients.
8. Configurer le port local et la liaison réseau.
9. Configurer le tunnel zrok ou un reverse proxy HTTPS.
10. Mettre à jour l’adresse serveur dans les clients si l’URL publique change.
11. Vérifier l’API, les comptes, les documents, les permissions, les rappels et les sauvegardes.
12. Garder l’ancien serveur intact et en lecture seule jusqu’à validation complète du nouveau.
13. Ne basculer les utilisateurs qu’après validation.
14. Conserver un plan de retour arrière.

Ne pas copier un fichier SQLite pendant que le serveur écrit dedans sans utiliser la procédure de sauvegarde cohérente prévue par l’application.

---

## 16. Dépannage rapide

| Symptôme | Première vérification |
|---|---|
| Application inaccessible sur le PC | `Test-NetConnection 127.0.0.1 -Port 3000` puis `/api/health` |
| API locale OK, URL publique KO | Processus zrok, partage public, authentification et connectivité Internet |
| URL publique OK, connexion refusée | Authentification, origine CORS, session et journaux API |
| Serveur redémarre en boucle | `C:\RevetementData\logs\server.log`, port déjà occupé, build et version Node |
| Documents absents après migration | Vérifier que le dossier `uploads` a été copié avec la base |
| Android ne se connecte pas | URL exacte, HTTPS valide, `/api/health`, réseau mobile et version APK |
| Windows ne se connecte pas | URL serveur configurée, session, certificat HTTPS et API |
| Release Android échoue | Vérifier les secrets de signature sans jamais afficher leurs valeurs |
| Données manquantes | Arrêter les modifications, préserver les fichiers et examiner les sauvegardes avant toute restauration |

---

## 17. Informations qui doivent rester dans le coffre d’exploitation

Ce document ne doit contenir aucun secret. L’administrateur doit conserver séparément et de façon sécurisée :

- l’accès au compte GitHub et les autorisations nécessaires ;
- les secrets GitHub Actions Android ;
- le keystore Android et ses mots de passe ;
- l’accès/jeton du compte zrok ;
- les accès administrateur Windows ;
- les paramètres de routeur ou de DNS si utilisés ;
- les emplacements réels de sauvegarde ;
- les contacts de récupération.

Ne jamais déposer ces éléments dans GitHub, même dans un dépôt privé.

---

## 18. Checklist de reprise par un nouvel agent

Avant de modifier quoi que ce soit, le nouvel agent doit :

- [ ] Lire ce document et `README.md`.
- [ ] Lire `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT_WINDOWS_FR.md` et `docs/BACKUP_RESTORE.md`.
- [ ] Vérifier la branche et le commit actuels.
- [ ] Vérifier la release la plus récente et les workflows GitHub.
- [ ] Identifier le chemin réel du code, le chemin des données et le port.
- [ ] Vérifier la tâche planifiée Windows.
- [ ] Vérifier le processus Node et `/api/health`.
- [ ] Vérifier séparément le tunnel/reverse proxy.
- [ ] Vérifier la présence d’une sauvegarde complète et son intégrité.
- [ ] Ne pas afficher ni demander les secrets.
- [ ] Ne pas effacer, migrer ou remplacer des données sans accord et sauvegarde.
- [ ] Faire les changements sur une branche et fournir les résultats des tests.
- [ ] Mettre à jour ce guide si l’architecture ou les commandes réelles changent.

### Règle finale

Ce guide est un document vivant. Chaque changement réel de serveur, de port, de tunnel, de base, de méthode de sauvegarde, de signature Android ou de publication doit être reflété ici avec sa date et une preuve vérifiable. Si une information n’a pas été vérifiée sur la machine, elle doit rester marquée comme « à vérifier » et ne jamais être présentée comme un fait.
