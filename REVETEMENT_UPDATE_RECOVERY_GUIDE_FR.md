# REVÊTEMENT ERP — Guide de Mise à Jour, Compatibilité et Reprise (FR)

**Version de référence :** `v1.4.1`

---

## 1. Principe de sécurité absolue

Toute mise à jour de REVÊTEMENT ERP doit **préserver intégralement** :
1. La base SQLite de production (`REVETEMENT_DATA_DIR`).
2. Les pièces jointes et documents versionnés (`REVETEMENT_UPLOAD_DIR`).
3. La configuration locale (`.env`, clé publique de licence, secret de session, origines CORS).
4. Les licences actives et les appareils autorisés (`company_licenses`, `license_devices`).

Les migrations de schéma en `v1.4.1` sont **strictement additives** (`ensureColumn`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`). Aucune colonne ni donnée existante n’est supprimée.

---

## 2. Procédure de mise à jour sécurisée

### Étape 1 : Sauvegarde préalable obligatoire
1. Depuis **Administration → Sauvegardes**, déclenchez une sauvegarde manuelle SQLite et vérifiez son apparition dans la liste.
2. Arrêtez proprement le service Node.js (`SIGTERM` / `SIGINT` — garantit la fermeture SQLite WAL propre).
3. Copiez hors du dossier applicatif :
   - Le dossier `REVETEMENT_DATA_DIR` complet.
   - Le dossier `REVETEMENT_UPLOAD_DIR` complet.
   - Le fichier `.env`.
   Horodatez l’archive (ex. `revetement-pre-update-YYYY-MM-DD`).

### Étape 2 : Déploiement de la nouvelle version
1. Remplacez les fichiers applicatifs **sans écraser** `.env`, `REVETEMENT_DATA_DIR`, `REVETEMENT_UPLOAD_DIR` ni `REVETEMENT_BACKUP_DIR`.
2. Exécutez :
   ```bash
   npm ci
   npm run build
   ```
3. (Optionnel, recommandé) Vérifiez le schéma et les tests en pré-production : `npm test`.

### Étape 3 : Redémarrage et contrôles post-mise à jour
1. Démarrez le serveur : `npm start`.
2. Les migrations additives s’exécutent automatiquement au démarrage.
3. Contrôlez :
   - `GET /api/health` → `"status":"ok"`.
   - Connexion avec un compte `OWNER` ou `ADMIN`.
   - **Administration → Configuration** : vérifiez le compteur d’utilisateurs actifs (ex. `1/1` ou `N/N`), les paramètres entreprise, le statut de la licence commerciale et la liste des appareils.
   - **Administration → Journal d’audit** et **État du système** : aucune anomalie.
   - Ouverture d’une facture et d’un document existant (vérification de l’accès aux pièces jointes).

---

## 3. Compatibilité des clients Windows et Android

- Les clients **anciens** déjà configurés sur une URL HTTPS conservent leur fonctionnement normal (`server/security.ts` maintient la compatibilité CORS).
- Les **nouvelles installations** Windows (Tauri) et Android exigent la saisie de l’URL du serveur entreprise lors du premier lancement (suppression des URL de tunnel développeur codées en dur).
- Mettre à jour les clients bureau/mobile en parallèle ou après le serveur est recommandé afin d’assurer l’alignement des nouveaux écrans.

---

## 4. Procédure de retour arrière (Rollback)

En cas d’incident critique après une mise à jour :
1. Arrêtez immédiatement le service Node.js.
2. Restaurez les binaires/code de la version précédente (`dist/`, `server/`, `package.json`, `node_modules`).
3. Si la nouvelle version a modifié des données pendant le test, restaurez la sauvegarde `REVETEMENT_DATA_DIR` et `REVETEMENT_UPLOAD_DIR` effectuée à l’Étape 1.
4. Conservez le fichier `.env` d’origine.
5. Redémarrez le service et contrôlez `GET /api/health`, la connexion utilisateur et l’intégrité des dernières factures/pièces.
6. Consignez la cause de l’incident et la date du rollback dans votre registre d’exploitation interne.

---

## 5. Reprise après sinistre (Disaster Recovery)

Sur une machine neuve :
1. Installez Node.js 22 LTS et déployez REVÊTEMENT ERP (`npm ci && npm run build`).
2. Restaurez `.env`, `REVETEMENT_DATA_DIR` (depuis la dernière sauvegarde SQLite valide) et `REVETEMENT_UPLOAD_DIR`.
3. Démarrez avec `npm start` : les données, comptes, rôles, journaux et licences valides hors-ligne repartent immédiatement.
4. Si l’ancien matériel était enregistré sous une licence commerciale à quota strict, utilisez **Administration → Configuration → Remplacer** pour remplacer l’empreinte de l’ancien poste avec motif d’audit.
