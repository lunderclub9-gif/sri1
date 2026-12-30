# REVÊTEMENT ERP — Commercial Presentation, License Inventory & Maturity Matrix

**Version in repository:** `1.4.3` (note: current `main` commit `8dcdf5d9ac6c` is ahead of published tag `v1.4.3` built from `b8b5d4b466d2`; see Section 10).  
**Evidence standard:** Every status, test result, checksum, and dependency license below reflects verified artifacts in this workspace or read-only checks against `github.com/lunderclub9-gif/sri1`. No customers, revenue, testimonials, market share, legal certifications, or valuations are fabricated.

---

## 1. Executive Product Overview

**REVÊTEMENT ERP** is a multi-company, offline-capable business management ERP initially tailored for surface-treatment, industrial coatings, and contracting SMEs, with a modular architecture designed for commercial licensing across web browsers, Windows desktop (Tauri/NSIS), and Android (Kotlin/Jetpack Compose).

- **Default language:** French (`fr-DZ`), with commercial white-label branding and module gating.
- **Core value proposition:** Unifies project/site execution, quoting, invoicing, purchasing, multi-warehouse inventory, HR/payroll, bank reconciliation, double-entry SCF accounting, and G50 tax previews in a single self-hostable local-first system that runs on modest Windows hardware without mandatory cloud subscriptions.

---

## 2. Commercial Feature Catalog

- **Multi-Company & Tenant Isolation:** Independent company workspaces sharing one deployment with per-company composite uniqueness constraints across 13 business tables plus per-company accounting period keys.
- **Unified Authentication & RBAC:** Consistent Sign In / Create Account welcome screen across Web, Windows, and Android; email-or-username sign-in, password visibility toggle, password recovery, account approval workflow, session persistence, device revocation, and role-based permissions (`OWNER` and operational roles).
- **CRM & Partners:** Customers and suppliers with per-company codes, contact records, balances, and cross-company isolation.
- **Projects & Site Operations:** Multi-activity workflows, phases, quality inspections, work logs, linked purchases/expenses/stock movements, and live project profitability.
- **Sales & Finance:** Quotes converted in one click to invoices or projects, integer-centime HT/TVA/TTC math, customer/supplier payments with idempotency keys, unified cash ledger, and bank reconciliation with cut-off date handling.
- **Inventory & Purchasing:** Multi-warehouse balances, partial warehouse transfers with strict negative-balance prevention (`409`), purchase orders linked to projects, receiving with automatic stock updates and auto-expenses.
- **HR & Payroll:** Employee onboarding, payroll runs, partial salary payments, and 5-sheet XLSX export with Excel formulas.
- **Double-Entry Accounting (SCF) & Tax:** Journal entries, immutable posted entries (`409` on edit/delete, correction via reversal), Trial Balance, General Ledger, Balance Sheet, Income Statement, Class 5 Cash Flow, AR/AP aging (`411`/`401`), per-company period closing, and Algerian G50 preview (pending licensed CPA sign-off).
- **Commercial Licensing & White-Label:** Plan catalog (`src/domain/plans.ts`), public `GET /api/license/plans`, `commercial_orders`, offline Ed25519 license issuance CLI (`server/scripts/license-cli.ts`), logo/accent branding, and `enabledModules` gating.
- **Backup, DR & Monitoring:** Online SQLite snapshots + mirrored uploads + SHA-256 manifest, `PRAGMA foreign_key_check`, non-destructive dry-run restore (**Test à blanc**), automatic pre-restore safety snapshot, and urgent owner alerts on auto-backup failure.

---

## 3. Technical Architecture Overview

| Layer | Technology | Role |
| :--- | :--- | :--- |
| Frontend | React 19, Vite 8, TypeScript, Tailwind CSS 4, Recharts, Lucide | Responsive SPA & PWA |
| Backend | Node.js 22, Express 4, Zod, ExcelJS | REST API, auth, RBAC, monitoring, sync |
| Database | Embedded SQLite (`node:sqlite`, WAL mode) | Local-first persistent storage (Windows compatible) |
| Windows Client | Tauri 2 + NSIS installer (French) | Native desktop launcher & webview wrapper |
| Android Client | Kotlin + Jetpack Compose (Gradle 8.10.2, SDK 35) | Field companion app with offline outbox & notifications |
| CI/CD | GitHub Actions (`ci.yml`, `release.yml`, `verify-windows-installer.yml`) | Automated Linux, Windows x64, and Android builds |

---

## 4. Security & Privacy Overview

- **Server-side authorization:** All operational, financial, accounting, HR, and admin routes enforce authentication and role/permission checks.
- **Tenant isolation:** Composite per-company uniqueness constraints, `company_id` query scoping across routes/sync/monitoring/notifications, and adversarial automated isolation tests (including 2-company and 3-company suites).
- **Financial & audit integrity:** Posted journal entries cannot be edited or deleted directly; audit logging records authentication, administrative, approval, tax, and backup events.
- **Transport & secrets:** HTTPS reverse-proxy deployment guide (`docs/DEPLOYMENT_WINDOWS_FR.md`); Android release signing uses GitHub Actions secrets with strict SHA-256 certificate pinning (`f122d57c...`); offline license keys use Ed25519 asymmetric verification.
- **Known limits:** No external penetration test or formal ISO 27001 / SOC 2 certification has been performed.

---

## 5. Screenshots & Visual Verification Status

Real runtime screenshots are **not** bundled in this text-only workspace because no headless browser screenshot tool is installed here. Before investor or buyer demos, capture fresh screenshots from the running Windows/Web/Android builds showing: (1) two-option welcome screen, (2) main dashboard, (3) project profitability, (4) stock & multi-warehouse view, (5) double-entry accounting & cash flow, (6) bank reconciliation, and (7) Administration → Sauvegardes (*Test à blanc*).

---

## 6. Deployment & Licensing Overview

- **On-premise Windows server + clients:** Preserves existing local SQLite production architecture (`docs/DEPLOYMENT_WINDOWS_FR.md`, `deploy/windows/update-server.ps1`). Zero mandatory cloud lock-in.
- **Commercial licensing:** Offline Ed25519 signed license files control active plan and enabled modules without phoning home.
- **Localization honesty:** Only `DZ` (Algérie / SCF / TVA / G50) has active rules (`IMPLEMENTED_PENDING_CPA_SIGNOFF`). `FR`, `BE`, `CA`, `GB`, and `US` are explicitly marked `FRAMEWORK_ONLY` and must not be sold as legally certified.

---

## 7. Competitive Positioning & Differentiation

| Capability | Typical Low-Cost SMB Invoicing | Mid-Market Cloud ERP | REVÊTEMENT ERP |
| :--- | :--- | :--- | :--- |
| Works on local Windows server / low bandwidth | Rare | Cloud-only | **Native local SQLite + HTTPS proxy** |
| Industrial coatings / multi-activity projects | Generic | Requires customization | **Built-in activities, phases & profitability** |
| Multi-company composite DB isolation | Weak / single-tenant | Yes (high seat cost) | **Built-in with automated adversarial tests** |
| Offline-first Android field companion | Rare | Extra paid add-on | **Included in monorepo** |
| Offline Ed25519 licensing for white-label resellers | No | No | **Included CLI & module gating** |
| Per-seat recurring cloud cost | Low | High | **Self-hostable, zero mandatory SaaS fees** |

*(Qualitative capability comparison; no unverified market-share numbers or competitor pricing claims are stated.)*

---

## 8. Third-Party Dependency & License Inventory

Scanned directly from `package.json` and all **549** installed packages in `node_modules`:

### Direct Runtime Dependencies (`package.json`)
| Package | Installed Version | License |
| :--- | :--- | :--- |
| `@google/genai` | `2.32.0` | `Apache-2.0` |
| `@tailwindcss/vite` | `4.3.5` | `MIT` |
| `@vitejs/plugin-react` | `6.4.0` | `MIT` |
| `dotenv` | `17.4.2` | `BSD-2-Clause` |
| `exceljs` | `4.4.0` | `MIT` |
| `express` | `4.22.3` | `MIT` |
| `lucide-react` | `0.546.0` | `ISC` |
| `react` | `19.3.1` | `MIT` |
| `react-dom` | `19.3.1` | `MIT` |
| `recharts` | `3.11.3` | `MIT` |
| `vite` | `8.4.6` | `MIT` |
| `zod` | `4.6.7` | `MIT` |

### Direct Development Dependencies (`package.json`)
| Package | Installed Version | License |
| :--- | :--- | :--- |
| `@types/express` | `4.17.25` | `MIT` |
| `@types/node` | `22.20.8` | `MIT` |
| `@types/react` | `19.3.4` | `MIT` |
| `@types/react-dom` | `19.3.0` | `MIT` |
| `autoprefixer` | `10.7.1` | `MIT` |
| `esbuild` | `0.28.2` | `MIT` |
| `tailwindcss` | `4.3.5` | `MIT` |
| `tsx` | `4.23.18` | `MIT` |
| `typescript` | `7.1.2` | `Apache-2.0` |
| `vite-plugin-pwa` | `2.0.0` | `MIT` |

### Full Transitive Scan (549 installed npm packages)
- **MIT:** 462 | **ISC:** 31 | **BSD-3-Clause:** 19 | **Apache-2.0:** 17 | **BlueOak-1.0.0:** 8 | **BSD-2-Clause:** 5 | **MPL-2.0:** 2 (`lightningcss@1.33.0`, `lightningcss-linux-x64-gnu@1.33.0` — weak file-level copyleft, unmodified) | **Dual `(MIT OR GPL-3.0-or-later)`:** 1 (`jszip@3.10.2` — used under MIT) | **Other permissive (`CC-BY-4.0`, `MIT AND Zlib`, `MIT OR CC0-1.0`, `MIT AND ISC AND BSD-3-Clause`):** 4.
- **Mandatory strong copyleft (GPL-only / AGPL / SSPL / BUSL):** **0**.
- *Note:* Native Rust (`src-tauri/Cargo.toml`) and Android Gradle (`android/app/build.gradle.kts`) dependencies should also be audited via `cargo-license` / Gradle license plugin during CI due diligence.

---

## 9. Product Maturity Matrix (17 Modules)

Legend: **(1)** Fully implemented & tested · **(2)** Implemented, needs further validation · **(3)** Partially implemented · **(4)** Planned · **(5)** Blocked by external verification / regulatory approval.

| Module | Class | Honest Justification |
| :--- | :---: | :--- |
| Accounting (SCF) | **2** | Double-entry, immutability (`409`), reversals, trial balance, cash flow, AR/AP & period isolation tested; external CPA review still required; `accounting_accounts.code` globally shared |
| Finance (Invoicing/Payments/Recon) | **1** | Quotes→invoices, idempotent payments, supplier balances, unified cash ledger, and cut-off bank reconciliations verified end-to-end across 1- and 3-company suites |
| Inventory & Warehouses | **1** | Multi-warehouse balances, partial transfers with `409` guards, movements, and per-company SKUs tested end-to-end |
| CRM / Partners | **1** | Customer/supplier records, per-company codes, and strict 3-way isolation verified |
| Sales | **1** | Quotes, one-click invoice/project conversion, HT/TVA/TTC math, and payment tracking tested |
| Purchasing | **1** | PO creation, project linking, receiving, auto-expenses, and partial supplier payments tested |
| HR | **2** | Employee records, onboarding, and multi-company isolation tested; broader lifecycle (leave/evals/contracts) can be deepened |
| Payroll | **5** | Payroll runs, partial payments, and 5-sheet XLSX export tested, **but** Algerian CNAS/IRG statutory calculations require licensed CPA/social-security sign-off |
| Projects | **1** | Multi-activity projects, phases, inspections, work logs, stock/expense linkage, and profitability tested |
| Documents | **2** | Atomic document handling & SHA-256 backup mirroring tested; base64 `15mb` JSON uploads should evolve to streaming storage for large scale |
| Notifications | **1** | Per-company monitoring checks, overdue alerts, auto-backup failure alerts, and cross-company `404` guards verified |
| Reporting | **2** | Trial balance, cash flow, AR/AP aging, G50 preview, project profitability, and payroll XLSX verified; PDF/executive report polish can expand |
| Multi-Company Management | **1** | Composite per-company uniqueness migration, company switching, and 3-company end-to-end isolation suite verified |
| Security | **2** | Server-side RBAC, auth flows, session revocation, audit logs, and adversarial isolation tests pass; external pentest not yet performed |
| Windows Desktop (Tauri) | **2** | Automated CI workflow & published `v1.4.3` installer exist (`b8b5d4b466d2`), **but** `main` (`8dcdf5d9ac6c`) has not yet been re-released as `v1.4.4`, and clean-VM manual QA is not executed in this Linux container |
| Android Companion | **2** | Published signed `v1.4.3` APK exists (`b8b5d4b466d2`) with pinned release certificate, **but** `main` (`8dcdf5d9ac6c`) needs a `v1.4.4` release build, and physical-device QA is not performed in this container |
| Web Application | **1** | Builds cleanly (`tsc --noEmit` + `vite build` + `esbuild`), serves live APIs with auth checks, and passes automated suites; separate production hosting verification remains outside this container |

---

## 10. GitHub Release & Artifact Status (Verified Read-Only)

- **Repository:** `https://github.com/lunderclub9-gif/sri1` (public, default branch `main`)
- **Latest commit on `main`:** `8dcdf5d9ac6c7937a93b5d1c77a179d54984646a` (`2026-12-30T18:28:28Z`, *"feat(db): enhance backup integrity checks and company isolation"*)
- **Previous commit on `main`:** `e1915770d3bf` (*"feat(auth): add username support and improve authentication flow"*)
- **Open PR:** `#6` — `https://github.com/lunderclub9-gif/sri1/pull/6` (`fix/acquisition-readiness-docs-v1.4.3`)
- **CI runs queued for `8dcdf5d9`:**
  - `CI`: `https://github.com/lunderclub9-gif/sri1/actions/runs/52813186081`
  - `Verify Windows Installer (no release)`: `https://github.com/lunderclub9-gif/sri1/actions/runs/52813186138`
  - `Release Windows & Android`: `https://github.com/lunderclub9-gif/sri1/actions/runs/52813186218`
- **Important version-tag gap:** Published release **`v1.4.3`** (`https://github.com/lunderclub9-gif/sri1/releases/tag/v1.4.3`, published `2026-12-27T20:16:14Z`) was built from commit **`b8b5d4b466d2`**, **before** commits `e1915770d3bf` and `8dcdf5d9ac6c`. Because `package.json` is still `1.4.3` and tag `v1.4.3` exists, `release.yml` skips republishing binaries until bumped to `1.4.4`.
- **Published `v1.4.3` checksums (verbatim from `SHA256SUMS.txt`):**
  - `Revetement-Setup-1.4.3.exe` (3,788,645 bytes): `b7013e819e8d6184b1983f74262605015c2830c5db7f51fd97c40b73c26658ef`
  - `Revetement-Android-1.4.3.apk` (2,676,380 bytes): `7f5c114e9de03c9689e4f0eb07bce75d3b6151a4a82fad54ed9feb6a17b45ba0`
  - `Revetement-Server-1.4.3.zip` (4,809,662 bytes): `5dc1ca95b56a86ef99a1b458fd69e32927c63a57817f033217f6064a4bb46a7d`
  - `INSTALLATION_FR.md`: `805734f3f8d9320c348973861b649233396ad7a103fd896b7fae9a5d543214ff`
  - `SERVER_UPDATE_FR.md`: `7e6ee50e0db17a51781055383021871700a4d52cbb4c26ee74551fcea7d6ddb8`

---

## 11. IP Ownership & Acquisition Due-Diligence Checklist

- [ ] Signed IP assignment confirming sole ownership of all source code, brand assets, icons, and documentation.
- [ ] Confirmation of ownership/custody of the Android release signing keystore (never committed to git) and Ed25519 licensing private key.
- [ ] Rust (`Cargo.toml`) and Android (`Gradle`) transitive license reports exported from CI.
- [ ] Bump version to `1.4.4` across `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `android/app/build.gradle.kts` (+ release notes) to publish fresh signed Windows/Android/Server artifacts containing the latest hardening commits.
- [ ] External Algerian CPA sign-off letter on SCF, TVA, G50, CNAS, and IRG rules.
- [ ] Independent security review / penetration test before enterprise contracts.
- [ ] Real pilot customer deployments, retention metrics, and documented support SLA.
- [ ] Refactor oversized modules (`server/routes/operations.ts`, `src/components/modules/AdminModule.tsx`, `server/db.ts`, `server/routes/admin.ts`) and plan object-storage migration for large uploads.
- [ ] Resolve or close stale open PR `#6` on GitHub.
