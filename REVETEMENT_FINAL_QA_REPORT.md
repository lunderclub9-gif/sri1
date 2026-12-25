# REVÊTEMENT ERP v1.4.2 — Final Quality Assurance Report

**Date:** 2026-12-25  
**Version Audited:** `1.4.2` (`versionCode = 142` on Android)  
**Release Verdict:** **NO-GO / BLOCKED FOR COMMERCIAL DISTRIBUTION**  
*(All executable server/web tests, database checks, and security fixes pass in this environment. Release is held pending CI-built & signed Windows EXE / Android APK artifacts, GitHub Release publication, and physical-device validation.)*

---

## 1. Executive Summary

Independent QA, security, performance, and release-engineering verification of the `v1.4.2` snapshot identified **one release-documentation mismatch / reliability defect** and **three multi-company security isolation vulnerabilities** — all fixed and verified by automated tests in this pass.

### Critical & High Defects Found and Fixed During QA
1. **Multi-company login session breach (Critical — fixed):** `POST /api/auth/login` did not pass the user's company membership to `createSession()`, defaulting every newly logged-in user (including users belonging solely to Company B) to `company_id = 'default'`. Fixed in `server/routes/auth.ts` and hardened in `server/auth.ts` (`attachAuth`).
2. **Cross-company admin user & session exposure (High — fixed):**
   - `PATCH /api/admin/users/:id`, `PATCH /api/admin/users/:id/toggle`, `POST /api/admin/users/:id/reset-password`, and `DELETE /api/admin/users/:id` queried `users` globally without checking `company_memberships`. Fixed in `server/routes/admin.ts`.
   - `GET /api/auth/sessions` and `POST /api/auth/sessions/:id/revoke` allowed a Company B `ADMIN` to inspect/revoke sessions of other companies and the `OWNER`. Fixed in `server/routes/auth.ts`.
3. **Global whole-database backups exposed to non-OWNER company admins (High — fixed):** `POST/GET/DELETE /api/admin/backups*` and `backups` in `GET /api/admin/overview` operate on the single shared SQLite database containing all companies, yet permitted any company's `ADMIN`. Restricted strictly to `OWNER` in `server/routes/admin.ts`.
4. **Atomic document upload/replace mismatch vs v1.4.2 release notes (High — fixed):** `docs/releases/RELEASE_NOTES_v1.4.2_FR.md` and `SERVER_UPDATE_v1.4.2_FR.md` claimed async temp-file + atomic rename + isolated `runMonitoringChecks()`, but `server/routes/documents.ts` still used synchronous `fs.writeFileSync` directly to `targetPath` and unguarded `runMonitoringChecks()`. Fixed for upload, update, and replace (with `fsync`, atomic rename, `.tmp`/orphan cleanup, and isolated reminder checks), plus strict `company_id` filter on the replace `UPDATE`.
5. **Server version metadata missing from `/api/health` (Low — fixed):** `/api/health` now reads `version` from `package.json` and returns `"version": "1.4.2"`.

---

## 2. Version Consistency Check

| Manifest | Version Field | Value | Status |
|---|---|---|---|
| `package.json` | `version` | `1.4.2` | PASS |
| `src-tauri/tauri.conf.json` | `version` / `userAgent` | `1.4.2` / `REVETEMENT-ERP/1.4.2` | PASS |
| `src-tauri/Cargo.toml` | `version` | `1.4.2` | PASS |
| `android/app/build.gradle.kts` | `versionName` / `versionCode` | `1.4.2` / `142` | PASS |
| Server `/api/health` | `version` | `1.4.2` | PASS (after fix) |

`.github/workflows/release.yml` enforces exact alignment across all four manifests and validates `versionCode == major*100 + minor*10 + patch` (`142 == 1.4.2`).

---

## 3. Regression Test Matrix (Verified Here)

Command executed: `npm test` (after all fixes)  
Result: **138 / 138 tests passed across 22 suites, 0 failed, 0 cancelled, 0 skipped** (`13.29s`).

| Module / Capability | Test Evidence | Status |
|---|---|---|
| Domain Math (Finance, TVA, Coating Estimator, Payroll) | `finance.test.ts`, `payroll.test.ts`, `algerianTax.test.ts` | PASS |
| Workflow, RBAC, Navigation, Collection Tools | `workflow.test.ts`, `rbac.test.ts`, `navigation.test.ts`, `collectionTools.test.ts` | PASS |
| Dashboard, Projects, Planning, CRM, Quotations, Invoices | `integration.test.ts`, `business-transformation.test.ts`, `full-business-scenario.test.ts` | PASS |
| Procurement, Stock, Costs & Profitability | `full-business-scenario.test.ts`, `business-transformation.test.ts` | PASS |
| HR, Payroll & Accounting (SCF) | `erp-integration-payroll.test.ts`, `enterprise-accounting-tax.test.ts` | PASS |
| Documents (Atomic Upload/Replace, Versioning, Magic Bytes) | `documents-atomic.test.ts` + 5 MB live benchmark | PASS |
| Administration, Permissions & Sessions | `admin-users.test.ts`, `documents-atomic.test.ts` | PASS |
| Multi-Company Isolation | `multi-company-isolation.test.ts`, `documents-atomic.test.ts` | PASS |
| Commercial Licensing (Ed25519) | `license.test.ts` | PASS |
| Notifications & Reminders | `reminders.test.ts`, `notifications.test.ts` | PASS |
| Offline Operations & Sync Recovery | `sync.test.ts`, `offline-sync.test.ts`, `offline-recovery.test.ts` | PASS |
| Backup & Restore (DB + Uploaded Files + SHA-256) | Isolated Scenario E verification script | PASS |
| Clean Install, CORS & Remote Security | `clean-install.test.ts`, `desktop-cors.test.ts`, `remote-security.test.ts`, `stability-security.test.ts`, `excel-security.test.ts` | PASS |
| TypeScript Check (`npm run lint`) | `tsc --noEmit` — 0 errors | PASS |
| Production Build (`npm run build`) | `vite build && esbuild` — succeeded | PASS |
| Browser Sanity (`playwright-cli`) | `1440×900` & `390×844`, `0` console errors, `0` failed requests, `0px` horizontal overflow, `colorScheme: dark` | PASS |

---

## 4. Verification Scope Separation (Code/CI vs Sandbox vs Physical Devices)

| Check Area | Verified in This Sandbox | Not Executed / Blocked |
|---|---|---|
| Backend, SQLite, API, Domain & Web UI | Yes (`npm test`, `tsc`, `vite build`, `esbuild`, headless Chromium) | Full authenticated interactive tour of all 12 modules post-fix |
| Windows Desktop (Tauri / WebView2 NSIS `.exe`) | Manifest & CSP/launcher code review only | **`cargo`/`rustc` absent** — NSIS `.exe` NOT built or run on Windows 11 |
| Android Companion (Kotlin Compose `.apk`) | Manifest, signing gate, `NotificationScheduler.kt`, `ReminderWorker.kt` code review only | **`java`/`gradle` absent** — APK NOT compiled, unit-tested, or signed here |
| Dark Dropdowns & Notification Delivery | CSS (`color-scheme: dark`, `appearance: base-select`) and delivery-tracking code verified | Physical Windows WebView2 and Android device verification required |
| GitHub PRs, CI Runs & Release URL | `.github/workflows/release.yml` reviewed | **No `.git` directory or `gh` CLI** — PRs/CI runs/Release URL unverified |

---

## 5. Deliverable Artifacts Produced Here

| Deliverable | Status |
|---|---|
| `REVETEMENT_FINAL_QA_REPORT.md` | Produced |
| `REVETEMENT_SECURITY_REPORT.md` | Produced |
| `REVETEMENT_PERFORMANCE_REPORT.md` | Produced |
| `REVETEMENT_DATABASE_COMPATIBILITY_REPORT.md` | Produced |
| `REVETEMENT_RELEASE_NOTES.md` | Produced |
| `release-artifacts/revetement-erp-server-v1.4.2.tar.gz` (`4.6 MB`) | Built & verified clean (no `.env`, DB, uploads, backups, or secrets) |
| `release-artifacts/SHA256SUMS.txt` | Generated & verified (`0da690dd8ebc064088601004d97d766629d3f5fb4dcdb5ba9cc0b49654fcf6a3`) |
| Windows Installer EXE (`Revetement-Setup-1.4.2.exe`) | **BLOCKED** — must be built by GitHub Actions (`windows-latest`) |
| Signed Android APK (`Revetement-Android-1.4.2.apk`) | **BLOCKED** — must be built & signed by GitHub Actions with release keystore |
| Verified GitHub Release URL | **BLOCKED** — repository/tag push not available in this sandbox |

---

## 6. Release Gate & Remaining Risks

**Do NOT distribute commercially yet.** Before approving production release:
1. Run GitHub Actions `release.yml` on `main` / tag `v1.4.2` to produce and verify `Revetement-Setup-1.4.2.exe`, signed `Revetement-Android-1.4.2.apk` (with pinned SHA-256 cert), and server bundle + `SHA256SUMS.txt`.
2. Re-check pinned Windows native optional dependency versions in `.github/workflows/release.yml:117` against `package-lock.json` during the CI run.
3. Verify on physical Windows 11 (WebView2) and Android devices: dark `<select>` dropdown rendering, notification delivery after permission grant/denial, reboot catch-up, and urgent ongoing notification dismissal.
4. Keep single-company-per-instance deployment recommended for high-assurance customers because `accounting_accounts` / `accounting_periods` remain shared tables in the SQLite schema (see `REVETEMENT_SECURITY_REPORT.md`).
