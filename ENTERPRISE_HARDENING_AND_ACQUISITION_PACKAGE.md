# REVÊTEMENT — Enterprise Hardening & Acquisition Readiness Package

**Document scope:** Factual technical due-diligence summary covering multi-tenant database integrity, tenant isolation hardening, double-entry accounting verification, country localization status, backup/disaster recovery verification, platform build verification, and remaining commercial blockers.

No customer counts, revenue figures, market share estimates, external certifications, or valuations are stated in this document because none are verified in this repository.

---

## 1. Executive Summary

| Area | Status | Evidence |
| :--- | :--- | :--- |
| Automated test suite (`npm test`) | Passing | **153 / 153 tests**, 23 suites, 0 failures (verified in this workspace) |
| TypeScript check (`tsc --noEmit`) | Passing | Clean exit 0 |
| Production web/server build (`npm run build`) | Passing | Compiled cleanly via Vite + TypeScript build pipeline |
| Multi-tenant composite uniqueness | Implemented & tested | 13 business tables migrated to `UNIQUE (company_id, <col>)` and `accounting_periods` migrated to `PRIMARY KEY (company_id, code)` |
| Tenant isolation audit | Verified & hardened | Cross-company leaks fixed across notifications, monitoring jobs, sync pull/conflict resolution, period closing, payroll expenses, and tax audit logs; covered by adversarial tests |
| Double-entry accounting engine | Hardened & tested | Integer-centime math verified on Trial Balance, net result, Cash Flow (Class 5), and AR/AP aging (`411` / `401`); posted journal entries reject `PUT`, `PATCH`, and `DELETE` with `409` |
| Country localization | Honest status labeling | `DZ` (Algérie / SCF / TVA / G50) is `IMPLEMENTED_PENDING_CPA_SIGNOFF`; `FR`, `BE`, `CA`, `GB`, `US` are explicitly marked `FRAMEWORK_ONLY` |
| Backup & disaster recovery | Hardened & tested | Foreign-key integrity checks added to backup verification; non-destructive dry-run restore endpoint + UI action added; automatic backup failures emit urgent owner alerts |
| Native Windows / Android builds | Not executed here | GitHub Actions CI defines jobs for both; no Java/Gradle/Android SDK or Rust/Cargo/Tauri toolchain is installed in this container |
| Git repository history / branches | Unavailable here | Workspace has no `.git` directory |

---

## 2. Architecture & Module Overview

REVÊTEMENT is a multi-platform ERP combining:

- **Web & Server (`src/`, `server/`):** React + Vite + TypeScript frontend served with an Express + Node.js 22 backend using local SQLite (`node:sqlite`), retaining full offline-first Windows desktop compatibility.
- **Commercial Licensing (`src/domain/plans.ts`, `server/scripts/license-cli.ts`):** Plan definitions, public `GET /api/license/plans`, `commercial_orders` tracking, Ed25519 offline license issuance CLI, white-label branding, and module gating (`enabledModules`).
- **Unified Authentication:** Email-or-username sign-in, registration, logout, password visibility toggle, password reset flows, persistent session validation, and a consistent two-option welcome screen across Web, Windows, and Android.
- **Core ERP Domains:** Partners/CRM, Projects, Quotes & Invoices, Expenses, Inventory & Warehouses, Purchase Orders, Employees & Payroll, Assets, Contracts, Approvals, Double-Entry Accounting (SCF), Tax/G50 Rules, Notifications & Monitoring, Offline Sync, and Administration/Backups.
- **Desktop & Mobile Clients (`src-tauri/`, `android/`):** Tauri Windows desktop wrapper and native Kotlin/Jetpack Compose Android companion app (built and tested via GitHub Actions).

---

## 3. Multi-Tenant Database Integrity (Phase 1)

`server/db.ts` exports `UNIQUE_CONSTRAINT_CLASSIFICATION` defining the uniqueness scope of every key:

### Global Keys (Cross-Tenant / System)
- `users.email` (unified cross-company/cross-platform sign-in)
- `users.username` (partial unique index, case-insensitive unified sign-in)
- `sessions.token_hash` (cryptographic bearer session token)
- `sync_operations.idempotency_key` (global client retry key)
- `backup_records.file_name` (physical snapshot archive on disk)
- `accounting_accounts.code` (shared system SCF reference; future per-company sub-account extension planned)

### Per-Company Composite Keys
- `activities(company_id, activity_key)`
- `partners(company_id, code)`
- `projects(company_id, reference)`
- `invoices(company_id, number)`
- `expenses(company_id, reference)`
- `stock_products(company_id, sku)`
- `purchase_orders(company_id, number)`
- `employees(company_id, employee_code)`
- `assets(company_id, code)`
- `contracts(company_id, reference)`
- `approvals(company_id, reference)`
- `journal_entries(company_id, entry_number)`
- `notifications(company_id, dedupe_key)`
- `accounting_periods(company_id, code) [PRIMARY KEY]`
- `company_memberships(user_id, company_id) [PRIMARY KEY]`
- `bank_reconciled_entries(company_id, source_type, source_id) [PRIMARY KEY]`

### Per-Warehouse & Per-User Keys
- `stock_warehouse_balances(company_id, product_id, warehouse) [PRIMARY KEY]`
- `user_preferences.user_id [PRIMARY KEY]`
- `user_notification_preferences.user_id [PRIMARY KEY]`

### Migration Safety
`migrateGlobalUniqueConstraintsToCompanyScoped(db)` runs inside `runMigrations(db)`:
1. On populated databases, takes an atomic `VACUUM INTO` pre-migration snapshot (`revetement_pre_migration_mt_<stamp>.sqlite`) recorded in `backup_records`.
2. Rebuilds affected tables transactionally while preserving existing rows, additive columns, and secondary indexes.
3. Restores `PRAGMA foreign_keys = ON` and verifies zero violations via `PRAGMA foreign_key_check;`.
4. Verified in automated tests against a populated legacy single-column-unique schema.

---

## 4. Tenant Isolation Audit & Fixes (Phase 2)

Every defect identified during the endpoint and background-job audit was fixed and covered by adversarial automated tests in `server/tests/enterprise-hardening.test.ts`:

| Finding | Risk | Fix |
| :--- | :--- | :--- |
| `accounting_periods` used global `PRIMARY KEY (code)` | Closing a period in Company B silently overwrote Company A's status | Migrated to `PRIMARY KEY (company_id, code)` and updated `POST /api/accounting/periods/:code/close` to `ON CONFLICT(company_id, code) DO UPDATE` |
| Unscoped monitoring & notification lifecycle | Overdue invoice alerts from Company B leaked into Company A; Company B could archive or delete Company A's notifications | Added `companyId` parameter to `createNotification()` and `recalculateProjectActualCost()`; refactored `runMonitoringChecks()` to iterate active companies; scoped all `/api/notifications*` routes and deliveries `JOIN` by `company_id` |
| `sync.ts` asset pull gated on `companyId === 'default'` | Secondary tenants could not pull their own assets | Replaced gate with `WHERE company_id = ?`; scoped `nextEmployeeCode(db, companyId)` and conflict-resolution `SELECT`/`UPDATE` queries by `company_id` |
| Missing `company_id` in `operations.ts` employee lookup | Cross-company lookup risk on `client_record_id` | Scoped `employees` lookup and collision checks across invoices, projects, expenses, stock products, purchase orders, employees, and assets by `company_id` |
| Missing `company_id` in `contracts.ts` & `core.ts` collision checks | False duplicate collisions across tenants | Scoped reference/code collision checks by `company_id` |
| Unscoped `payroll.ts` expense auto-numbering | Cross-tenant sequence collision on payroll auto-expenses | Scoped `COUNT(*)` and collision check by `company_id` |
| Unscoped `accounting.ts` `nextEntryNumber` | Cross-tenant journal entry numbering collision | Scoped `nextEntryNumber(db, companyId, journalCode, year)` by `company_id` |
| Missing `companyId` on `tax.ts` rule audit log | Incomplete tenant attribution in audit trail | Added `companyId` to `logAudit` in `PATCH /tax/rules/:id` |

---

## 5. Double-Entry Accounting Verification (Phase 3)

Hardening in `server/routes/accounting.ts`:

- **Immutability guards:** Posted journal entries return `409 Conflict` on `PUT`, `PATCH`, and `DELETE /api/accounting/entries/:id`. Corrections must use reversals (`POST /api/accounting/entries/:id/reverse`).
- **Period isolation:** Each company closes and maintains its own accounting periods independently.
- **New integer-centime endpoints:**
  - `GET /api/accounting/cash-flow` — computes Class 5 cash/bank movements and prior opening balance.
  - `GET /api/accounting/ar-ap-summary` — computes aging buckets (`current`, `days1to30`, `days31to60`, `days61to90`, `over90`) reconciled against GL control accounts `411` (clients) and `401` (fournisseurs).
- **Independent automated math checks (`enterprise-hardening.test.ts`):**
  - Trial Balance debits = credits = `139,750,000` centimes (`balanceCheckMinor === 0`).
  - Net result = `15,000,000` centimes.
  - Cash Flow = `110,000,000` centimes.
  - AR (`411`) = `13,800,000` centimes; AP (`401`) = `5,950,000` centimes.

---

## 6. Localization Honesty Matrix (Phase 4)

Defined in `src/domain/localization.ts` and surfaced via `GET /api/admin/consistency-check`:

| Code | Country | Standard | Status |
| :--- | :--- | :--- | :--- |
| `DZ` | Algérie | SCF (TVA 19% / 9% / 0%, G50, NIF/NIS/RC/AI, 1,000,000 DA TTC cash rule, TAP repealed) | `IMPLEMENTED_PENDING_CPA_SIGNOFF` |
| `FR` | France | PCG / DGFiP / CA3 | `FRAMEWORK_ONLY` |
| `BE` | Belgique | Framework placeholder | `FRAMEWORK_ONLY` |
| `CA` | Canada | Framework placeholder | `FRAMEWORK_ONLY` |
| `GB` | Royaume-Uni | Framework placeholder | `FRAMEWORK_ONLY` |
| `US` | États-Unis | Framework placeholder | `FRAMEWORK_ONLY` |

Only `DZ` contains active domain defaults, and even `DZ` requires formal review and sign-off by a licensed Algerian CPA before regulatory filing. `FRAMEWORK_ONLY` packs must never be marketed as legally certified.

---

## 7. Backup & Disaster Recovery (Phase 5 & Phase 7)

- **`verifyBackupIntegrity()` (`server/db.ts`):** Now executes `PRAGMA foreign_key_check;` and reports `foreignKeyViolations` alongside SQLite integrity check, manifest validity, and attachment file hashes.
- **`testRestoreToTemp(fileName)` (`server/db.ts`):** Performs a non-destructive dry-run restore into a temporary SQLite copy, validating SQLite integrity, foreign keys, table count, row counts for 9 core tables, and uploaded file hashes. Verified in tests (`restorable: true`, `rowCounts.journal_entries === 4`).
- **Owner-only API & UI:** Added `POST /api/admin/backups/:fileName/test-restore` in `server/routes/admin.ts` with audit logging, wired to the **Test à blanc** button alongside **Vérifier** in `src/components/modules/AdminModule.tsx` (*Administration → Sauvegardes*).
- **Operational alerting:** `server/monitor.ts` emits an urgent `AUTO_BACKUP_FAILED` owner notification when `maybeRunAutoBackup()` fails.

---

## 8. Platform Build & CI Workflow Status (Phase 6)

Verified in this workspace:
- `npm test`: **153 / 153 passed** across 23 suites (0 failures).
- `npm run lint` (`tsc --noEmit`): **Passed** cleanly.
- `npm run build`: **Passed** cleanly.
- Live runtime smoke checks on port 3000 verify health/public routes (`200`) and auth-protected routes (`401`).

Inspected in `.github/workflows/ci.yml` (not executed in this Linux Node-only container):
- **Web & Server Verify:** Node 22 build, tests, lint, Tauri config JSON validation.
- **Android Unit Tests & Debug Build (CI Only):** Java 17, Android SDK platform 35 / build-tools 35.0.0, unit tests, debug APK artifact (CI verification only, never released).
- **Windows x64 Clean Install & Build:** Clean npm install, Windows native optional dependencies check, Windows server updater PowerShell syntax check, TypeScript check, production build.

---

## 9. Remaining Real Blockers & Next Steps

1. **External regulatory sign-off:** Engage a licensed Algerian CPA/tax advisor to review and certify SCF, G50, TVA, CNAS, and IRG defaults prior to live commercial tax filings.
2. **Per-company chart of accounts extension:** `accounting_accounts.code` remains globally shared as the base SCF reference; support tenant-scoped custom sub-accounts if customers require conflicting custom codes.
3. **Native release pipelines:** Run `.github/workflows/ci.yml` and release signing workflows on GitHub Actions to produce and verify signed Windows `.exe`/MSI and Android APK/AAB binaries.
4. **Codebase maintainability:** Break up large monolithic modules (`server/routes/operations.ts`, `src/components/modules/AdminModule.tsx`, `server/db.ts`, `server/routes/admin.ts`) and migrate base64 `15mb` JSON uploads toward streaming/multipart object storage.
5. **Commercial validation:** Conduct pilot deployments with real target businesses to collect operational metrics, support SLAs, and conversion evidence before claiming commercial traction.
