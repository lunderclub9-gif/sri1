# REVÊTEMENT ERP — Rapport de Tests d’Isolement Multi-Entreprises

**Version auditée :** `v1.4.1`  
**Date :** 25 décembre 2026  
**Résultat global `npm test` :** **136 / 136 tests réussis — 21 / 21 suites — 0 échec**

---

## 1. Méthodologie de contrôle

Chaque test d’isolement crée deux entreprises distinctes (`default` / Alpha et `companyBId` / Beta), deux utilisateurs restreints (`ACCOUNTANT` Alpha uniquement, `ACCOUNTANT` Beta uniquement) ainsi qu’un `OWNER` basculant explicitement sa session entre les deux entreprises.

Les tentatives testées couvrent :
- Lecture de listes (`GET`) en cross-tenant → doit retourner **0 enregistrement étranger**.
- Manipulation d’identifiants (`GET`, `PATCH`, `DELETE`, `POST` sur l’ID d’une autre entreprise) → doit retourner **HTTP 404** (ou **403** si permission/changement de société non autorisé).
- Création de relations croisées (fournisseur/produit/client/projet d’une autre entreprise) → doit retourner **HTTP 404**.
- Validation d’entrées de personnalisation (logo SVG XSS, URL `javascript:`) → doit retourner **HTTP 400**.
- Traçabilité d’audit (`audit_events.company_id`) → doit enregistrer l’entreprise active exacte.

---

## 2. Matrice d’isolement vérifiée par module

| Module / Route | Périmètre `company_id` vérifié | Comportement cross-tenant | Statut |
|---|---|---|---|
| `companies` (`GET /companies`, `POST /companies/switch`, `GET/PATCH /companies/current`) | Session + `company_memberships` | Switch non autorisé → `403`, logo SVG / `javascript:` → `400` | **Vérifié** |
| `core` (`projects`, `partners`, `tasks`, `calendar`, `notes`, `directory`, `dashboard`, `search`) | Toutes requêtes `SELECT`/`INSERT`/`UPDATE`/`DELETE` + vérif. client/projet | `GET /projects/:id` étranger → `404`, liste Beta vide | **Vérifié** |
| `operations` (`finance/invoices`, `convert`, `payments`, `supplier-balances`, `expenses`, `stock`, `purchase-orders`) | `company_id` + vérif. client/projet/fournisseur/produit/compte | PO avec fournisseur/produit étranger → `404`, facture/extourne étrangère → `404` | **Vérifié** |
| `operations` (`hr/employees`, `hr/leaves`, `assets`, `assets/maintenance`, `approvals`) | `company_id` ajouté sur `employees`, `leave_requests`, `assets`, `maintenance_records`, `approvals` | `DELETE` employé/équipement étranger → `404`, listes Beta vides | **Vérifié** |
| `contracts` (`GET`, `POST`, `PATCH`, `renew`, `DELETE`) | `company_id` + vérif. `partnerId`/`projectId` + préfixe réf. isolé | Création avec client étranger → `404`, `DELETE` étranger → `404` | **Vérifié** |
| `documents` (`GET`, `POST`, `PATCH`, `replace`, `versions`, `download`, `trash`, `DELETE`) | `company_id` + anti-collision `clientDocumentId` | `DELETE` étranger → `404`, liste Beta vide | **Vérifié** |
| `accounting` & `tax` (écritures SCF, balance, G50, déclarations) | `company_id` strict | Balance Beta à `0`, TVA G50 Beta à `0`, extourne/MAJ étrangère → `404` | **Vérifié** |
| `payroll` (présences, bulletins, paiements) | `company_id` strict | Audit `grep` confirmé sur 100 % des requêtes SQL de `payroll.ts` | **Vérifié** |
| `admin` (`overview`, `users`, `company`, `reports/analytics`, `reports/export/xlsx`) | `JOIN company_memberships` + `company_id` | `totals.totalProjects`, `contractsSummary.totalCount`, `employeesSummary.length` = `0` pour Beta | **Vérifié** |
| `sync` (`push` / `pull`) | `company_id` + RBAC strict par opération | Notes/tâches Alpha invisibles dans `pull` Beta | **Vérifié** |
| `license` (`status`, `activate`, `devices/register`, `devices/:id/replace`) | `company_id` strict + signature Ed25519 liée à `companyId` | Licence Beta refusée sur Alpha (`403`), appareils isolés | **Vérifié** |

---

## 3. Correction critique découverte pendant la vérification navigateur

Lors du test Playwright sur une installation vierge (`POST /api/auth/setup`), le compteur affichait `0/0 utilisateur(s) actif(s)` parce que le compte `OWNER` initial n’était pas inséré dans `company_memberships` pour `'default'`.
- **Correctif appliqué :** `server/routes/auth.ts` insère désormais atomiquement `(ownerId, 'default', 'OWNER', nowIso)` dans `company_memberships` lors du setup initial (et synchronise `companyName` dans `companies` et `company_settings`).
- **Preuve post-correctif :** Re-test Playwright sur instance isolée → compteur **`1/1 utilisateur(s) actif(s)`** vérifié, puis modification et persistance après rechargement confirmées (`ALF`).

---

## 4. Résultats détaillés des tests automatisés

```text
# Commande exécutée : npm test
# Résultat :
# tests 136
# suites 21
# pass 136
# fail 0
```

Fichiers de tests notables inclus dans `npm test` :
- `server/tests/multi-company-isolation.test.ts` (4/4)
- `server/tests/license.test.ts` (5/5)
- `server/tests/desktop-cors.test.ts` (inclus)
- `server/tests/clean-install.test.ts`
- `server/tests/enterprise-accounting-tax.test.ts`
- `server/tests/full-business-scenario.test.ts`

### Note honnête sur les limites
- La vérification SQL porte sur les routes backend SQLite (`node:sqlite`). Si Supabase ou PostgreSQL est activé ultérieurement, des tests d’isolement RLS dédiés devront être rejoués.
