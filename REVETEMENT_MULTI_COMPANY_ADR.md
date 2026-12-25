# REVÊTEMENT ERP — Architecture Decision Record : Multi-Company Isolation (v1.4.1)

**Statut :** Implémenté de manière strictement additive — **EN ATTENTE D’APPROBATION** avant release commerciale  
**Portée :** Backend Express (`node:sqlite`), API REST `/api/*`, données locales, sauvegardes, et déploiements indépendants

---

## 1. Contexte et exigence

Prompt 4 exige que REVÊTEMENT ERP puisse être distribué commercialement à des entreprises indépendantes sans aucun risque de fuite ou de manipulation croisée de données :
- Utilisateurs, rôles et appartenances isolés par entreprise.
- Clients, fournisseurs, chantiers, factures, devis, paiements, écritures comptables, déclarations fiscales, stocks, bons de commande, RH, paie, flotte, contrats, documents, approbations, rapports et paramètres strictement isolés.
- **Contrainte de sécurité :** Aucune restructuration destructive de la base SQLite existante sans document d’architecture approuvé et plan de migration testé.

---

## 2. Comparaison des options architecturales

| Critère | Option A : Base SQLite séparée par entreprise | Option B : Base SQLite partagée avec `company_id` strict | Option C : PostgreSQL externe avec Row-Level Security (RLS) |
|---|---|---|---|
| **Isolement physique** | Très élevé (fichiers distincts) | Logique (application + clés étrangères + index) | Élevé (politiques DB natives) |
| **Maintenance sur PC 4 Go RAM / local** | Complexe (pool de connexions, backups multiples, migrations N fois) | Simple (un seul fichier SQLite WAL, backup atomique unique) | Lourd (nécessite un serveur PostgreSQL dédié) |
| **Multi-sociétés pour un même dirigeant** | Complexe (requêtes inter-bases / changement de handle DB) | Natif via `company_memberships` + `POST /api/companies/switch` | Natif mais complexe en déploiement hors-ligne |
| **Migration depuis v1.4.1** | Risquée (extraction/splitting destructif) | **Strictement additive** (`ensureColumn` + `CREATE TABLE IF NOT EXISTS`) | Réécriture majeure hors périmètre |
| **Coût de distribution commerciale** | Faible en mono-tenant, élevé en groupe multi-filiales | **Optimal** pour déploiement autonome par client | Adapté uniquement aux déploiements cloud managés |

---

## 3. Décision retenue (Recommandation)

**Modèle hybride pragmatique :**
1. **Déploiement commercial standard (entreprises clientes indépendantes) :** Chaque entreprise cliente installe sa **propre instance serveur** avec son propre dossier de données (`REVETEMENT_DATA_DIR`), sa propre base SQLite, ses propres pièces jointes (`REVETEMENT_UPLOAD_DIR`), son secret de session (`REVETEMENT_SESSION_SECRET`) et son `REVETEMENT_INSTANCE_ID`. C’est l’équivalent opérationnel de l’**Option A** entre clients commerciaux distincts (isolement physique total).
2. **À l’intérieur d’une même instance (groupe / filiales) :** Application stricte de l’**Option B** (`company_id` obligatoire sur toutes les tables métier, `company_memberships`, et scoping côté serveur via `getActiveCompanyId(req)` sur **chaque** route REST).

Ce choix préserve 100 % des données existantes, fonctionne hors-ligne sur des postes Windows modestes, et protège à la fois les clients indépendants et les groupes multi-filiales.

---

## 4. Plan de migration additif et testé

Toutes les modifications apportées à `server/db.ts` sont **non destructives** et **idempotentes** :

1. **Colonnes ajoutées (`ensureColumn`)** :
   - `company_id TEXT NOT NULL DEFAULT 'default'` sur : `activities`, `approvals`, `assets`, `maintenance_records`, `leave_requests` (complétant les tables déjà dotées de `company_id` : `sessions`, `projects`, `partners`, `invoices`, `expenses`, `payments`, `bank_accounts`, `stock_products`, `purchase_orders`, `contracts`, `documents`, `employees`, `tasks`, `calendar_events`, `notes`, `audit_events`, etc.).
   - Personnalisation sur `companies` : `legal_form`, `address`, `phone`, `email`, `website`, `logo_data_url`, `invoice_prefix` (`'FAC'`), `quote_prefix` (`'DEV'`), `invoice_footer`, `enabled_modules_json`, `default_language` (`'fr'`), `auto_backup_enabled` (`1`), `auto_backup_interval_hours` (`24`).
2. **Index secondaires (`CREATE INDEX IF NOT EXISTS`)** :
   - `idx_contracts_company`, `idx_documents_company`, `idx_assets_company`, `idx_approvals_company`, `idx_tasks_company`, `idx_partners_company`, `idx_stock_products_company`.
3. **Tables de licences commerciales (`CREATE TABLE IF NOT EXISTS`)** :
   - `company_licenses` (liée à `companies(id)` avec `ON DELETE CASCADE`) + `idx_company_licenses_company`.
   - `license_devices` (liée à `companies(id)` et `company_licenses(id)` avec `ON DELETE CASCADE`) + `idx_license_devices_lookup`.
4. **Rattachement initial du Propriétaire (`server/routes/auth.ts`)** :
   - Correction identifiée lors de la vérification Playwright : `POST /api/auth/setup` insère désormais immédiatement le compte `OWNER` dans `company_memberships` pour `'default'` et synchronise le nom commercial éventuel (`companyName`).

### Preuve de compatibilité ascendante et rollback
- Les lignes existantes héritent automatiquement de `company_id = 'default'` sans perte ni réécriture destructive.
- Avant toute mise à jour en production, une sauvegarde SQLite est créée (voir `REVETEMENT_UPDATE_RECOVERY_GUIDE_FR.md`).
- **Tests exécutés :** Suite `npm test` complète : **136/136 tests réussis (21/21 suites, 0 échec)**, incluant `clean-install.test.ts`, `multi-company-isolation.test.ts`, et `license.test.ts`.

---

## 5. Éléments hors périmètre nécessitant validation future
- Aucune migration destructive (suppression ou renommage de colonnes) n’a été effectuée.
- Un éventuel passage à PostgreSQL avec RLS reste une évolution future optionnelle uniquement si un hébergement SaaS mutualisé centralisé est retenu.
