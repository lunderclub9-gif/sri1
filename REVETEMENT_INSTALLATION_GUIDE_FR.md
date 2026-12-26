# REVÊTEMENT ERP — Guide d’Installation Commerciale (FR)

**Version :** `v1.4.1`  
**Langue principale :** Français  
**Principe clé :** Chaque entreprise cliente dispose de son propre serveur, de ses propres données et de ses propres identifiants — **aucune adresse de tunnel développeur n’est codée en dur.**

---

## 1. Prérequis serveur

- **Système :** Windows 10/11 (64 bits) ou Linux LTS (ex. Ubuntu 22.04/24.04).
- **Mémoire / Disque :** 2 Go RAM minimum (recommandé : 4 Go+), 5 Go d’espace libre pour la base et les pièces jointes.
- **Logiciel :** Node.js **22 LTS** ou supérieur (`node -v`).
- **Réseau :** HTTPS obligatoire pour tout accès distant hors réseau local (via reverse proxy Nginx, Caddy ou IIS).

---

## 2. Installation du serveur autonome

1. Déployez le paquet de l’application dans un dossier dédié (ex. `C:\RevetementERP\` ou `/opt/revetement-erp/`).
2. Installez les dépendances et compilez :
   ```bash
   npm ci
   npm run build
   ```
3. Créez le fichier `.env` à partir de `.env.example` et renseignez les valeurs propres au client :
   - `REVETEMENT_INSTANCE_ID` : identifiant unique de l’installation cliente.
   - `REVETEMENT_DATA_DIR` : dossier persistant de la base SQLite (ex. `C:\RevetementData\db`).
   - `REVETEMENT_UPLOAD_DIR` : dossier persistant des documents téléversés.
   - `REVETEMENT_BACKUP_DIR` : dossier des sauvegardes automatiques.
   - `REVETEMENT_SESSION_SECRET` : chaîne aléatoire d’au moins 32 caractères.
   - `REVETEMENT_PORT` : port local (par défaut `3000`).
   - `REVETEMENT_HOST` : `127.0.0.1` derrière un reverse proxy HTTPS, ou `0.0.0.0` sur un réseau local privé.
   - `REVETEMENT_ALLOWED_ORIGINS` : domaines autorisés en HTTPS (si clients bureau/mobile distants).
   - `REVETEMENT_LICENSE_PUBLIC_KEY` : clé publique Ed25519 (fournie par l’éditeur pour activer le contrôle de licence strict).
4. Démarrez le service :
   ```bash
   npm start
   ```
5. Vérifiez l’état du serveur : `GET https://<votre-domaine>/api/health` doit retourner `"status":"ok"` et `"service":"revetement-erp"`.

*(Sous Windows, le script `deploy/windows/install-server.ps1` est disponible dans le dépôt pour assister la mise en place.)*

---

## 3. Première mise en service (Entreprise & Propriétaire)

1. Ouvrez l’application dans le navigateur ou via le poste client.
2. Sur l’écran de première activation :
   - Saisissez le nom complet du Propriétaire, son adresse e-mail professionnelle et un mot de passe robuste (8 caractères minimum).
   - Le compte `OWNER` est immédiatement rattaché à l’entreprise `default` et la route `/api/auth/setup` se verrouille définitivement.
3. Rendez-vous dans **Administration → Configuration** et complétez la liste **Préparation de l’entreprise** :
   - Raison sociale, forme juridique, adresse, téléphone, e-mail, site web et logo (PNG/JPEG/WebP, 350 Ko max).
   - Régime fiscal (`REEL_TVA`, `IFU`, `EXEMPT`), NIF, RC, NIS, AI, devise, TVA par défaut, préfixes factures/devis et pied de page.
   - Modules activés pour l’entreprise.
   - Cadence de sauvegarde automatique quotidienne.
   - Activation du jeton de licence signé (si `REVETEMENT_LICENSE_PUBLIC_KEY` est configurée).
4. Créez les comptes collaborateurs dans **Administration → Utilisateurs & rôles** (principe du moindre privilège).

---

## 4. Client Windows Desktop (Tauri)

- La configuration `src-tauri/tauri.conf.json` et le lanceur `src-tauri/launcher/launcher.js` ne contiennent plus aucune adresse développeur hardcodée.
- **Premier lancement :** Le poste Windows affiche automatiquement l’écran de configuration demandant l’adresse du serveur de l’entreprise (ex. `https://erp.votre-entreprise.dz` ou `http://192.168.x.x:3000` sur réseau local).
- Cliquez sur **Vérifier et enregistrer** : le lanceur sonde `/api/health`, valide la réponse, puis mémorise l’URL localement.
- Pour modifier l’adresse ultérieurement : lancez le chargeur avec `?configure=1`.

---

## 5. Application mobile Android

- Les builds officiels reçoivent leur serveur par la variable GitHub Actions `REVETEMENT_DEFAULT_SERVER_URL` (URL HTTPS publique de l’entreprise).
- Lorsque cette variable est définie avant la compilation, l’APK vérifie automatiquement `/api/health` et se connecte au serveur préconfiguré au premier lancement.
- Si aucune URL n’a été injectée ou si le serveur est inaccessible, l’écran de configuration permet de saisir ou corriger l’adresse avant connexion.
- Pour changer de serveur dans une distribution client, utilisez les paramètres réservés à `OWNER` / `ADMIN`. La session est renouvelée après changement.
- Les jetons de session sont stockés de façon chiffrée via Android Keystore (`EncryptedSharedPreferences`).

---

### URL serveur injectée dans les releases

Dans **Settings → Secrets and variables → Actions → Variables**, définir `REVETEMENT_DEFAULT_SERVER_URL` avec l’origine HTTPS du serveur de cette distribution (sans chemin, paramètres ni jeton). Cette variable n’est pas un secret : elle est intégrée au client Windows et à l’APK.

Exemple de format : `https://erp.votre-entreprise.dz`.

Utiliser une valeur différente pour chaque client/installation indépendante. Ne jamais partager une même base SQLite entre des entreprises clientes indépendantes.

## 6. Sauvegardes recommandées

- Activez les sauvegardes automatiques dans **Administration → Configuration** (ex. toutes les 24 heures).
- Copiez périodiquement le dossier `REVETEMENT_BACKUP_DIR` et le dossier `REVETEMENT_UPLOAD_DIR` vers un support externe chiffré (règle 3-2-1).
- Testez régulièrement une restauration sur une instance secondaire.

### Limite d’environnement de compilation
Dans le conteneur cloud actuel, les outils natifs `cargo`/`rustc` (NSIS Windows) et `java`/`gradle` (APK Android) ne sont pas installés : les binaires natifs devront être compilés sur un runner CI Windows/Android dédié.
