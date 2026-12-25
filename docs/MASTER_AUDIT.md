# REVÊTEMENT ERP — Master Technical Audit (Phase 0)

> Audit basis: Direct inspection of the current workspace source files, database schema, API routes, frontend modules, Android Kotlin/Compose project, Tauri v2 config, Supabase SQL migrations, `package.json`, `bun.lock`, and test suite baseline (`npm test`: **89/89 passing across 11 suites**).
> Date: 2026-12-24 · App version: `1.2.9`

## 1. Repository Architecture Overview

| Layer | Technology | Entry Points & Notes |
| --- | --- | --- |
| **Web / PWA** | React 19, TypeScript, Tailwind CSS v4, Vite 8, `vite-plugin-pwa`, Recharts, Lucide | `src/App.tsx`, `src/api/client.ts`, `src/services/offlineStore.ts`, `src/components/modules/*` |
| **Backend API** | Node.js 22+, Express 4, Zod 4, ExcelJS, native `node:sqlite` (WAL) | `server.ts`, `server/db.ts`, `server/auth.ts`, `server/security.ts`, `server/monitor.ts`, `server/routes/*` |
| **Windows Desktop** | Tauri v2 (`dz.revetement.erp`, NSIS `.exe` installer) | `src-tauri/tauri.conf.json`, `src-tauri/src/*`, `deploy/windows/*` |
| **Android Native** | Kotlin, Jetpack Compose, Material 3 (`dz.revetement.companion`, `minSdk 26`, `targetSdk 35`) | `android/app/src/main/java/dz/revetement/companion/*` (100% native Compose ERP modules + `WorkManager` notifications + `LocalSnapshotStore` + `OfflineOutbox`) |
| **Optional Cloud Mirror** | Supabase REST + Storage (zero SDK dependency, native `fetch`) | `server/supabase.ts`, `supabase/migrations/001..005*.sql`, `server/scripts/migrate-sqlite-to-supabase.ts` |
| **Git Status** | No `.git` metadata directory present in this sandbox container | Changes must be reviewed via file diffs outside this container before merging to `main` |

## 2. Verification Baseline

- **Automated tests**: `npm test` executed — **89 passed, 0 failed, 11 suites** (duration ~7.8s).
- **Dependency audit (`bun audit`)**: 3 **moderate** transitive vulnerabilities detected in dev/archive dependencies:
  - `glob@11.1.0, 7.2.3` (`vite-plugin-pwa > workbox-build > glob`, `exceljs > archiver > archiver-utils > glob`) — AbortSignal cancellation bypass.
  - `minimatch@10.2.6, 5.1.9, 3.1.5` (same transitive chains) — potential DoS via `globparts` amplification & `escape()` mismatch.
  - No runtime exposure from untrusted user globs in backend routes, but transitive upgrades should be planned.

## 3. Verified Security Posture & Findings

### Existing Safeguards Verified Working
- **Password hashing**: `scrypt` with random 16-byte salt + `crypto.timingSafeEqual` verification (`server/auth.ts`).
- **Account enumeration resistance**: Generic login failure message + dummy `scrypt` check for nonexistent/inactive users (`server/routes/auth.ts`).
- **Sessions & Cookies**: SHA-256 hashed opaque 32-byte tokens, 7-day TTL, explicit revocation on logout / password change / user disable / admin password reset, `HttpOnly`, conditional `Secure`/`SameSite`.
- **CSRF Protection**: Dual-layer Origin/Referer host check + per-session HMAC-SHA256 `X-CSRF-Token` constant-time check for cookie-authenticated mutations; `Authorization: Bearer` exempt.
- **CORS & Trust Proxy**: Explicit allowlist (no wildcard `*` with credentials), strict `REVETEMENT_TRUST_PROXY` rejecting `true`/`*`/`all`.
- **Rate Limiting**: In-memory fixed-window limiters on `/api` (300/min), `/api/auth/login` & `/setup` (25/15m), `/api/auth/recover` (10/15m) with bounded bucket eviction.
- **File Uploads**: Extension allowlist + magic-bytes binary signature check + PE/ELF/shebang/HTML/SVG blocking + `path.resolve` with `path.sep` confinement (`server/security.ts`, `server/routes/documents.ts`).
- **Backups**: Online `sqliteBackup()` + upload file mirroring + SHA-256 manifest + `PRAGMA integrity_check` + automatic `pre_restore` safety snapshot (`server/db.ts`).
- **SQL Injection**: Parameterized prepared statements used throughout backend routes (only validated table identifiers in maintenance/test scripts).
- **XSS**: No `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, or `document.write` found in `src/`.

### Real Defects / Gaps Identified (Addressed in Phase 1 or Queued)
1. **CSV Formula Injection (`src/api/client.ts:125`) — MEDIUM [FIXING IN THIS CYCLE]**: `downloadCsv` escaped `;`, `"`, and `\n` but did not neutralize cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r`.
2. **Hard-Delete of Approved/Posted Financial Records (`server/routes/operations.ts:568,595`) — HIGH [FIXING IN THIS CYCLE]**: `DELETE /api/finance/expenses/:id` allowed deleting even `APPROVED` or `PAID` expenses; invoices lacked a dedicated reversal/cancel workflow (`POST /api/finance/invoices/:id/cancel`).
3. **Audit Trail Metadata Depth (`server/db.ts:680`) — MEDIUM [FIXING IN THIS CYCLE]**: `audit_events` did not store optional `company_id`, `session_id`, `prev_value_json`, or `new_value_json`.
4. **Multi-Company Isolation (`server/db.ts`, `server/routes/companies.ts`) — PARTIAL [FOUNDATION IMPLEMENTED]**: `companies`, `company_memberships`, session-scoped `getActiveCompanyId(req)`, and `/api/companies` routes are implemented. Accounting, tax/G50, core finance summary/invoice/expense mutations, and sync pull/push/conflicts are strictly scoped by `company_id`. Remaining follow-ups: composite PK `(company_id, code)` for `accounting_accounts`/`accounting_periods`, plus `company_id` scoping on `assets`, `core.ts`, and `admin.ts` search/Excel exports.
5. **General Double-Entry Accounting (`SCF`) — IMPLEMENTED**: Plan Comptable (SCF), journal entries, balanced double-entry enforcement, trial balance, general ledger, closing periods, income statement, and balance sheet implemented in `server/routes/accounting.ts` and `src/components/modules/AccountingTab.tsx`.
6. **Versioned Algerian Fiscal & Tax Engine (`G50`, `TVA`, `IBS`, `IRG`, `IFU`) — IMPLEMENTED**: Configurable/date-versioned tax rules engine, tax regime selector (`REEL_TVA` / `IFU` / `EXEMPT`), G50 monthly preparation, and declaration status workflow implemented in `server/routes/tax.ts` and `src/components/modules/TaxG50Tab.tsx`. Default rates remain flagged `REQUIRES_PROFESSIONAL_VALIDATION`.
7. **2FA / TOTP Optional Auth — MEDIUM [NOT IMPLEMENTED]**: Not yet implemented.
8. **Backup Encryption at Rest — MEDIUM [NOT IMPLEMENTED]**: Backups have SHA-256 integrity manifests and verified tamper-detection via `POST /api/admin/backups/:fileName/verify` (`verifyBackupIntegrity()`), but are not AES-256-GCM encrypted yet.
9. **Transitive `glob`/`minimatch` Advisories — LOW/MEDIUM**: Dev/archive chain in `bun audit`; upgrade when compatible upstream releases are pinned.
10. **Navigation Grouping — IMPLEMENTED (WEB)**: Web sidebar (`src/App.tsx`) now renders the 8-group enterprise architecture from `ENTERPRISE_NAV_GROUPS` in `src/domain/navigation.ts` (including direct deep-links to `Comptabilité SCF` and `Fiscalité DZ / G50`), while preserving `ERP_MODULE_GROUPS` / `ERP_DIRECTORY_MODULES` for Android directory compatibility.

## 4. Environment / Build Constraints (Verified)
- **Web / Backend**: Node.js + Vite + esbuild + `tsx --test` available and working.
- **Android APK compilation**: JDK, Gradle, and Android SDK are **not** installed in this sandbox; Kotlin/Compose changes can only be statically validated here and must be compiled via `./gradlew assembleDebug` or GitHub Actions CI.
- **Windows `.exe` compilation**: Rust/Cargo/NSIS are **not** installed in this sandbox; installer builds run in `.github/workflows/verify-windows-installer.yml` / `release.yml`.
- **Supabase Cloud**: Optional REST client exists (`server/supabase.ts`); credentials are not configured in this sandbox. The ERP operates fully on local SQLite with zero mandatory cloud dependency.
