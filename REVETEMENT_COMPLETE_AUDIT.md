# REVÊTEMENT ERP — Audit complet du dépôt (v1.4.1)

> **Statut de la phase :** **AUDIT UNIQUEMENT** — aucune modification du code applicatif n’a été effectuée pendant cette phase.  
> **Date d’inspection :** 25 décembre 2026  
> **Cible annoncée :** https://github.com/lunderclub9-gif/revatemnt  
> **Version vérifiée dans l’espace de travail :** `1.4.1` (`package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `android/app/build.gradle.kts` `versionCode = 141`)

---

## 1. Résumé exécutif

REVÊTEMENT ERP n’est plus au stade v1.2.1/v1.2.8 : l’espace de travail actuel correspond à une version **`1.4.1`** nettement plus avancée comprenant :
- Un serveur Node.js (`v22.24.0`) + Express + SQLite embarqué (`node:sqlite`, mode `WAL`, `foreign_keys = ON`) avec **57 tables**, **44 index explicites** (plus clés primaires et contraintes `UNIQUE` en colonne), **11 routeurs API** (`server/routes/*.ts`).
- Une interface Web/Bureau React 19 + TypeScript + Tailwind CSS v4 comprenant **18 fichiers de modules/onglets** dans `src/components/modules/` (incluant Comptabilité SCF, Fiscalité DZ/G50, Rapprochement bancaire, Dettes fournisseurs, Paie, Administration verticale repliable à 9 sections).
- Un client léger Windows Tauri v2 (`src-tauri/`) en Rust servant un lanceur web (`src-tauri/launcher/`) vers le serveur central.
- Un compagnon natif Android Jetpack Compose (`android/`, 20 fichiers Kotlin sources + 5 fichiers de tests JVM).
- Un socle multi-sociétés **partiellement déployé** (`companies`, `company_memberships`, `sessions.company_id`, isolation sur la comptabilité/fiscalité/paie/certains endpoints opérationnels, mais **non encore généralisé** à `core.ts`, `contracts.ts`, `documents.ts`, `admin.ts`, et plusieurs endpoints de `operations.ts`).

### Résultat de vérification technique exécutée (lecture seule)
| Contrôle | Commande / Outil | Résultat réel |
| --- | --- | --- |
| Typage TypeScript | `npm run lint` (`tsc --noEmit`) | **SUCCÈS** — 0 erreur |
| Suite automatisée Node/TSX | `npm test` (25 fichiers de test) | **SUCCÈS** — **129/129 tests réussis** (19 suites, 0 échec, 13,8 s) |
| Cohérence des versions | `package.json`, `tauri.conf.json`, `Cargo.toml`, `build.gradle.kts` | **ALIGNÉ** sur `1.4.1` (`versionCode = 141`) |
| Git / GitHub (branches, PRs, commits, releases) | `git`, `gh`, `.git/` | **NON VÉRIFIABLE ICI** — pas de dossier `.git`, pas de `gh` CLI |
| Compilation Android APK | `java`, `gradle` | **NON VÉRIFIABLE ICI** — absents du conteneur |
| Compilation Windows NSIS/Tauri | `cargo`, `rustc` | **NON VÉRIFIABLE ICI** — absents du conteneur |
| Tests appareils réels (Windows 4 Go / Android) | Appareils physiques | **NON EXÉCUTÉS** dans cet environnement |

---

## 2. Inventaire du dépôt et des artefacts existants

- **Racine :** `server.ts` (193 lignes), `vite.config.ts`, `tsconfig.json`, `package.json`, `metadata.json`, `walkthrough.md`.
- **Serveur (`/server`) :**
  - Core : `server/db.ts` (1 473 lignes), `server/auth.ts` (316 lignes), `server/security.ts` (409 lignes), `server/monitor.ts`.
  - Routeurs (11) : `accounting.ts`, `admin.ts`, `auth.ts`, `companies.ts`, `contracts.ts`, `core.ts`, `documents.ts`, `operations.ts` (3 321 lignes), `payroll.ts`, `sync.ts`, `tax.ts`.
  - Tests serveur (15 fichiers dans `server/tests/`, dont `desktop-cors.test.ts` présent sur disque mais non inclus dans le script `npm test` de `package.json`).
- **Domaine pur (`/src/domain`) :** 11 modules métier (`accounting`, `admin`, `algerianTax`, `collectionTools`, `finance`, `navigation`, `payroll`, `rbac`, `reminders`, `sync`, `workflow`) + 11 fichiers `.test.ts` associés.
- **Interface (`/src/components/modules`) :** 18 composants (`AccountingTab`, `AdminModule`, `AssetsModule`, `ContractsModule`, `CrmModule`, `DashboardModule`, `DocumentsModule`, `FinanceModule`, `HrModule`, `NotificationsModule`, `PayrollTab`, `PlanningModule`, `ProjectsModule`, `ReconciliationTab`, `ReportsModule`, `StockModule`, `SupplierPayablesTab`, `TaxG50Tab`).
- **Client Windows (`/src-tauri`) :** Lanceur `launcher/index.html` + `launcher/launcher.js` (182 lignes), `src/lib.rs` (7 lignes), `tauri.conf.json` (version `1.4.1`, installateur NSIS français).
- **Client Android (`/android`) :** `minSdk = 26`, `targetSdk = 35`, `compileSdk = 35`, 20 `.kt` sources (incluant `AndroidUpdateManager.kt`, `PdfDocumentExporter.kt`, `RvtDateTimePickers.kt`, `OfflineOutbox.kt`, `PhotoUploadQueue.kt`, `ReminderWorker.kt`) et 5 `.kt` de tests JVM.
- **Workflows CI/CD (`.github/workflows/`) :** `ci.yml`, `release.yml`, `verify-windows-installer.yml`.
- **Supabase (`/supabase/migrations`) :** Présent à titre de migration optionnelle (`npm run migrate:supabase`), mais le mode actif vérifié dans `server.ts` ligne 76 est `databaseMode: 'sqlite-local'`.
- **Documentation existante (`/docs`) :** Contient déjà `MASTER_AUDIT.md`, `FEATURE_MATRIX.md`, `INTEGRATION_MAP.md`, `MASTER_ROADMAP.md`, `MOBILE_FEATURE_MATRIX.md`, `DEVELOPMENT_PROGRESS.md` et les guides de release `v1.2.9` à `v1.4.1`. Ces documents **ne constituent pas une preuve** : l’audit ci-dessous repose directement sur le code source inspecté.

---

## 3. Audit base de données & protection des données (`server/db.ts`)

### Points forts vérifiés
- **Moteur & intégrité :** `node:sqlite` (`DatabaseSync`), `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA foreign_keys = ON` (lignes 20–23).
- **Stockage monétaire en entiers :** Colonnes `*_minor` (centimes) sur `invoices`, `invoice_lines`, `payments`, `expenses`, `bank_accounts`, `supplier_payments`, `purchase_orders`, `employees`, `payroll_runs`, `payroll_items`, `payroll_payments`, `bank_reconciliations`, `journal_lines`. Les seuls `.toFixed(2)` trouvés dans les routeurs serveur servent au formatage texte des journaux d’audit.
- **Migrations strictement additives :** Helper `ensureColumn()` (ligne 727) vérifiant `PRAGMA table_info(table)` avant `ALTER TABLE ... ADD COLUMN`. Aucune instruction `DROP TABLE` ou `DROP COLUMN` n’a été trouvée dans `server/db.ts`.
- **Sauvegarde & restauration réelle (`server/db.ts` lignes 71–268) :**
  - Utilise `sqliteBackup` en ligne (sans verrouiller destructivement la base).
  - Génère un manifeste `.manifest.json` avec empreinte `SHA-256` de la base **et de chaque fichier joint** copié depuis `UPLOAD_DIR`.
  - `verifyBackupIntegrity()` exécute `PRAGMA integrity_check` en lecture seule + contrôle `SHA-256` de la base et des pièces jointes.
  - `restoreFromBackup()` prend automatiquement une sauvegarde de sécurité `pre_restore` avant d’écraser la base, supprime les sidecars `-wal`/`-shm`, restaure les fichiers joints et réinscrit les enregistrements dans `backup_records`.
  - `deleteBackup()` interdit la suppression de la dernière sauvegarde valide.

### Faiblesses structurelles vérifiées
1. **Contraintes `UNIQUE` globales incompatibles avec le multi-sociétés sur base partagée** (`server/db.ts`) :
   - `users.email` (290), `partners.code` (334), `projects.reference` (349), `invoices.number` (433), `expenses.reference` (481), `stock_products.sku` (497), `purchase_orders.number` (525), `employees.employee_code` (579), `assets.code` (606), `documents.reference` (653), `contracts.reference` (767), `journal_entries.entry_number` (938).
   - **Impact :** Deux sociétés distinctes dans la même base SQLite entreront en collision `UNIQUE constraint failed` sur leurs séquences (`FAC-2026-001`, `DEV-2026-001`, `EMP-001`, etc.).
2. **Couverture `company_id` incomplète** (détail section 4).
3. **Absence de `CREATE UNIQUE INDEX` composites** (`0` trouvé) : les contraintes d’unicité dépendent de définitions de colonnes globales plutôt que de couples `(company_id, code)`.
4. **Suppression physique (`DELETE FROM`) sur plusieurs entités métier** : bien que certaines suppressions soient protégées par des vérifications serveur (ex. `CONVERTED`, `users` liés à des projets), `core.ts`, `contracts.ts`, `documents.ts` et `operations.ts` exécutent encore des `DELETE FROM` directs pour `leave_requests`, `employees`, `assets`, `maintenance_records`, `contracts`, `notes`, `tasks`, `calendar_events`.

---

## 4. Constats critiques de sécurité, RBAC et isolation multi-sociétés

### Points forts vérifiés
- **Mots de passe & sessions (`server/auth.ts`) :** Hachage `scrypt` avec sel aléatoire 16 octets + `crypto.timingSafeEqual`. Jetons de session hachés `SHA-256`, durée 7 jours, `HttpOnly`, `SameSite=Lax` en HTTPS de production (`SameSite=None; Partitioned` en mode preview/iframe), `trust proxy` strictement contrôlé (`server/security.ts`).
- **CSRF double couche (`server/auth.ts`):** Validation Origin/Referer/Sec-Fetch-Site + jeton HMAC-SHA256 dérivé par session (`REVETEMENT_SESSION_SECRET`).
- **Sécurité des fichiers (`server/security.ts` lignes 303–408) :** Vérification réelle des *magic numbers* (PDF, PNG, JPEG, WEBP, ZIP Office, OLE2, texte/CSV sans octet nul), blocage PE/ELF/shebang/HTML/SVG actifs, limite 10 Mo, `sanitizeFileName()` contre CRLF et path traversal, header `X-Content-Type-Options: nosniff`.
- **Anti-abus léger (`server/security.ts`):** Rate limiter en mémoire plafonné (`maxBuckets: 10_000`) adapté aux PC Windows 4 Go RAM, CORS par liste blanche explicite sans `*` avec credentials.
- **Échappement des erreurs :** Gestionnaire global `server.ts` ligne 164 masquant les stack traces.

### Faiblesses / écarts critiques vérifiés
| # | Constat vérifié | Localisation exacte | Sévérité |
| --- | --- | --- | --- |
| **F-01** | **Isolation multi-sociétés incomplète (fuite inter-sociétés possible)** : `0` filtre `company_id` dans `core.ts` (32 routes : dashboard, projets, partenaires, tâches, planning, notes), `contracts.ts` (5 routes), `documents.ts` (9 routes) et `admin.ts` (17 routes : rapports, exports Excel, paramètres société, utilisateurs, audit, sauvegardes). | `server/routes/core.ts`, `contracts.ts`, `documents.ts`, `admin.ts` | **CRITIQUE** |
| **F-02** | **Conversion devis et séquences sans `company_id`** dans `operations.ts` : `SELECT * FROM invoices WHERE id = ?` (ligne 307) et comptages de numérotation (`invoices` lignes 242/346, `expenses` 1336/1864, `stock_products` 1968/1973, `purchase_orders` 2101, `employees` 2244/2253). | `server/routes/operations.ts` | **CRITIQUE** |
| **F-03** | **Suppressions et lectures `assets`, `approvals`, `notifications`, `leave_requests`, `employees` non scopées par `company_id`** (`DELETE FROM leave_requests WHERE id = ?`, `employees`, `assets`, `maintenance_records`, `notifications`). | `server/routes/operations.ts` L.2438–2707, 3262 | **HAUTE** |
| **F-04** | **`sync.ts` partiellement isolé** : `getActiveCompanyId` utilisé sur `pull`/`push`/`status`, mais couverture non uniforme sur les 25 handlers (3 mentions explicites à inspecter ligne par ligne lors de la correction). | `server/routes/sync.ts` | **HAUTE** |
| **F-05** | **URL serveur codée en dur dans Tauri** : `https://revetement-dz.shares.zrok.io` figée dans `tauri.conf.json` (CSP ligne 20) et `src-tauri/launcher/launcher.js` (ligne 3). Empêche une distribution commerciale générique à plusieurs entreprises sans recompilation ou surcharge stricte. | `src-tauri/tauri.conf.json`, `launcher.js` | **HAUTE** |
| **F-06** | **Repli éphémère de secret CSRF** : sans `REVETEMENT_SESSION_SECRET`, un secret aléatoire est régénéré à chaque redémarrage (`server/auth.ts` L.16–31), invalidant les jetons CSRF (un avertissement est toutefois logué en production). | `server/auth.ts` L.16–31 | **MOYENNE** |
| **F-07** | **Parité Android incomplète sur les modules v1.4.x** : `ErpApi.kt` couvre les paiements fournisseurs et la paie (v1.3.0), mais pas les nouveaux endpoints **Comptabilité SCF (`/api/accounting/*`)**, **Fiscalité G50 (`/api/tax/*`)**, **Rapprochement bancaire (`/api/finance/reconciliations`)** ni **changement de société (`/api/companies/*`)**. | `android/.../data/ErpApi.kt` | **MOYENNE** |
| **F-08** | **Test existant non exécuté par `npm test`** : `server/tests/desktop-cors.test.ts` existe sur disque mais n’est pas listé dans le script `"test"` de `package.json`. | `package.json` L.11 | **FAIBLE** |
| **F-09** | **Taille importante de `operations.ts` (3 321 lignes) et `AdminModule.tsx` (2 299 lignes)** : dette de maintenabilité et risque de régression croisée. | `server/routes/operations.ts`, `AdminModule.tsx` | **MOYENNE** |
| **F-10** | **Synchronisation `SUPABASE` non active** : `supabase/migrations` et `migrate:supabase` existent, mais le backend démarre exclusivement en `sqlite-local`. Aucun mécanisme de licence commerciale ni d’onboarding multi-tenant SaaS n’est implémenté. | `server.ts` L.76 | **INFO / ROADMAP** |

---

## 5. Hypothèses non vérifiées (à confirmer avant mise en production)

1. **État réel de GitHub** (branches actives, PR ouvertes, tags/releases, historique des commits, workflows CI passés) — inaccessible sans `.git` ni `gh`.
2. **Compilation réelle du client Android (APK release signé)** et exécution des 5 tests JVM (`AuthAndOutboxTest`, `ErpModelsTest`, `PhotoUploadQueueTest`, `SyncQueueTest`, `AndroidUpdateManagerTest`) — Java/Gradle absents.
3. **Compilation réelle du client Windows (Tauri/NSIS)** et comportement mémoire sur un PC Windows 11 équipé de **4 Go RAM** — Rust/Cargo absents.
4. **Conformité comptable/fiscale/paie légale algérienne** (taux CNAS, IRG, barèmes G50, règles SCF officielles) — les moteurs calculent proprement en entiers, mais un expert-comptable doit valider les paramètres réglementaires.
5. **Résistance réelle hors ligne** (coupure serveur, changement Wi-Fi/4G, redémarrage téléphone/PC, pièces jointes lourdes) — couverte par tests unitaires/intégration serveur, non testée sur appareils physiques.
6. **Concurrence multi-utilisateurs prolongée** sur SQLite WAL avec fort volume de documents et de sync.

---

## 6. Ordre d’exécution recommandé

1. **Priorité 0 (Sécurité & Isolation des données) :** Décider du modèle commercial (**une installation isolée par entreprise** vs **multi-sociétés sur base partagée**). Tant que F-01 à F-03 ne sont pas corrigés, **ne pas activer le multi-sociétés en production pour des clients indépendants**.
2. **Priorité 1 (Prompt 2 — Cœur métier & finance) :** Consolider les écarts réels restants sur Finance/Comptabilité/Rentabilité projet/Devis-Contrats-Factures/CRM/Dashboard sans dupliquer les onglets déjà présents en v1.4.1.
3. **Priorité 2 (Prompt 3 — Opérations avancées & fiabilité) :** Compléter les maillons manquants sur Stock/Achats/RH/Documents/Offline/Notifications/Performance 4 Go, inclure `desktop-cors.test.ts`, modulariser `operations.ts`, et préparer le lanceur Windows multi-clients (suppression du domaine `zrok.io` codé en dur).
4. **Priorité 3 (Validation externe) :** Exécuter les builds Android (Gradle), Windows (Tauri/NSIS) et tests terrain hors ligne sur appareils réels via GitHub Actions / poste équipé.
