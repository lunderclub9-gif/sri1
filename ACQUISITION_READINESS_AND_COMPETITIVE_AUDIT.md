# REVÊTEMENT — Acquisition Readiness & Competitive Audit

**Product Version:** `1.4.3`  
**Audit Basis:** Direct inspection of the imported codebase (`lunderclub9-gif/sri1`), automated test execution in Node.js 22, and verified public competitor / Algerian tax documentation.  
**Notice of Honesty:** This report does **not** fabricate customers, revenue, ARR, external certifications, valuation figures, or native build passes. Any country pack outside Algeria (`DZ`) is explicitly architectural (`FRAMEWORK_ONLY`), and `DZ` defaults still require sign-off by a licensed Algerian expert-comptable (CPA) prior to statutory filing.

---

## 1. Executive Summary

REVÊTEMENT has progressed beyond a single-company operational tool into a modular, multi-company, white-label ERP platform with:

- Unified authentication across Web, Windows desktop wrapper, and Android companion (email or username sign-in, duplicate prevention, two-option welcome screen).
- Commercial SaaS packaging (`TRIAL`, `STANDARD`, `PRO`, `ENTERPRISE` in `DZD`, `EUR`, `USD`), server-side order pricing, offline Ed25519 cryptographic license issuance/verification CLI, and live white-label branding + per-company module toggles.
- Core industrial/construction ERP modules: Projects & coating/surface-prep estimating, CRM/partners, Quotes/Invoices/Payments, Expenses, Stocks/Transfers/Purchase Orders, HR/Payroll foundation, SCF Accounting, Algerian Tax/G50 preparation, Documents, Approvals, Audit log, and Backups.
- Newly added **deterministic enterprise consistency & pre-audit checks** (`GET /api/admin/consistency-check` + Admin → *État du système* panel) and **country localization registry** (`src/domain/localization.ts`).
- Newly remediated **5 unscoped cross-company sequence counters** in `server/routes/operations.ts` so secondary tenants no longer leak global counts or collide on auto-generated expense, SKU, PO, or employee codes.

**Current readiness verdict:** Strong functional prototype / early commercial-ready core for **single-site or small multi-company Algerian industrial/coating SMEs** on local SQLite + LAN/remote access. **Not yet at institutional M&A due-diligence readiness** until external CPA sign-off, composite per-tenant `UNIQUE` constraints, CI-verified native Windows/Android release artifacts, and real paying pilot customers exist.

---

## 2. Competitive Positioning & Market Pricing Benchmarks

| Vendor | Public Pricing Benchmark | Strengths | Weaknesses / Gap REVÊTEMENT Exploits |
| --- | --- | --- | --- |
| **Odoo** | One App Free ($0); Standard ~$25–$31/user/mo; Custom ~$49–$61+/user/mo (needed for multi-company, API, Studio, self-hosting) | Broad ecosystem, polished UI, strong international adoption | Per-user pricing scales steeply for field teams; construction/coating workflows require paid third-party apps; heavier footprint |
| **ERPNext** | $0 open-source license; Frappe Cloud resource-based ~$10–$50+/mo total | Flat infrastructure scaling, solid manufacturing/accounting | Specialized surface-prep/coating estimating and Algerian G50/SCF compliance require custom Python work |
| **Dolibarr** | $0 self-hosted; DoliCloud Basic ~€14/user/mo; Premium ~€30 base + €15/user/mo | Simple SMB deployment, modular | Lighter fit for multi-activity industrial/construction job costing and offline field operations |
| **Sage** | Sage 50cloud ~$1,500–$3,200+/yr; Sage 100 / Contractor ~$9,000–$12,000+/yr; Sage X3 $80–$150+/user/mo + $50K–$200K+ implementation | Trusted accounting pedigree, enterprise depth | High total cost of ownership, heavy IT administration, poor agility for emerging-market SMEs |

### REVÊTEMENT's Defensible Wedge
1. **Flat per-company pricing** (with device limits per plan) instead of punishing per-user fees across large field crews.
2. **Offline-resilient architecture**: Ed25519 signed licenses verified offline + Android local snapshot/outbox/photo queue + local Windows/SQLite deployment with low RAM footprint.
3. **Vertical domain fit**: coating/surface-prep estimating (consumption per m², coats, whole-container rounding), multi-activity project margin allocation without double-counting, and Algerian SCF/G50 preparation.
4. **White-label multi-company shell**: each tenant configures branding, legal/tax identity, invoice/quote prefixes, currency, and active modules.

---

## 3. Regulatory & Localization Status (Verified Rules vs Implementation)

### Verified Algeria (`DZ`) Tax / Accounting Rules
- **TVA rates (CTCA):** 19% standard, 9% reduced (closed statutory list), 0% exempt/zero-rated. IFU regime does not collect/deduct TVA.
- **G50 monthly declaration:** Filed monthly via **Jibayatic** by the **20th** of the following month (next working day if weekend/holiday). **TAP has been abolished.** Covers TVA, IRG/salaries, third-party IRG/IBS withholdings, and cash stamp duty.
- **1,000,000 DZD cash rule:** Input TVA is **not** deductible on supplier purchase invoices exceeding **1,000,000 DA TTC** settled in cash; bank transfer, check, or bank cash deposit is required for deductibility. Supported supplier listing must include NIF, RC, and invoice reference.
- **SCF Class 4 Account `445`:** `4451` TVA collectée, `4452`/`4456` TVA déductible, `4457` TVA due / Crédit de TVA.

### Country Localization Matrix (`src/domain/localization.ts`)

| Country | Code | Standard | Default Currency | Status |
| --- | --- | --- | --- | --- |
| Algérie | `DZ` | SCF | `DZD` | `IMPLEMENTED_PENDING_CPA_SIGNOFF` |
| France | `FR` | PCG | `EUR` | `FRAMEWORK_ONLY` |
| Belgique | `BE` | PCMN | `EUR` | `FRAMEWORK_ONLY` |
| Canada | `CA` | ASPE / IFRS | `CAD` | `FRAMEWORK_ONLY` |
| Royaume-Uni | `GB` | FRS 102 | `GBP` | `FRAMEWORK_ONLY` |
| États-Unis | `US` | US GAAP | `USD` | `FRAMEWORK_ONLY` |

---

## 4. What Was Fixed & Added in This Cycle

1. **Tenant isolation hardening (`server/routes/operations.ts`):**
   - Scoped 5 previously global `SELECT COUNT(*)` sequence queries by `company_id = ?` across:
     - `POST /api/finance/expenses`
     - PO receipt auto-generated expenses
     - `POST /api/stock/products` (auto-SKU)
     - `POST /api/stock/purchase-orders` (auto-number)
     - `POST /api/hr/employees` (auto-employee code)
   - Added a short tenant tag suffix (`compTag`) for non-default companies so secondary tenants cannot collide on global `UNIQUE` columns while keeping the `'default'` company numbering format unchanged.
2. **Country localization & cash-rule engine (`src/domain/localization.ts`):**
   - Registry cleanly separating implemented Algerian defaults (`IMPLEMENTED_PENDING_CPA_SIGNOFF`) from future architectural country packs (`FRAMEWORK_ONLY`).
   - Deterministic `evaluateAlgerianCashTvaRule()` enforcing the 1,000,000 DA TTC cash payment threshold.
3. **Enterprise consistency & pre-audit endpoint (`GET /api/admin/consistency-check`):**
   - Protected by `requirePermission('admin', 'view')` and strictly scoped to the active `company_id`.
   - Zero-AI deterministic checks:
     1. SCF double-entry balance (`total_debit_minor != total_credit_minor`).
     2. Negative stock balances (`available_qty < 0`).
     3. Overdue unpaid client invoices.
     4. Approved DZD expenses > 1,000,000 DA TTC (cash payment deductibility review).
     5. Missing company fiscal identifiers (`NIF` / `RC`).
     6. Employee contracts expiring within 30 days.
     7. Backup recency (> 7 days or missing).
   - Also returns the honest localization readiness matrix.
4. **Admin UI integration (`src/components/modules/AdminModule.tsx`):**
   - Integrated **Contrôle de cohérence & pré-audit** and **Couverture comptable & fiscale par pays** into *Administration → État du système*.
5. **Automated tests (`server/tests/consistency-and-localization.test.ts`):**
   - Verifies localization honesty, Algerian cash TVA rule edge cases, 401/403 RBAC, strict tenant isolation on seeded anomalies, and isolated multi-company sequence generation.
   - Registered inside `npm test` (total suite: **150 tests**).

---

## 5. Honest Risk Register & Remaining Blockers

### Previously Stale Items Verified as Resolved
- **Remote tunnel URL hardcoding (old R-03):** The Tauri launcher no longer hardcodes a personal `zrok.io` URL; the interstitial header is only attached conditionally when connecting to a `*.zrok.io` host, and `tauri.conf.json` uses a generic CSP.
- **Desktop CORS test coverage (old R-11):** `server/tests/desktop-cors.test.ts` is already included in `npm test`.

### Active Risks Requiring Remediation Before Acquisition / Enterprise Scale

| Priority | Risk / Gap | Evidence in Repo | Recommended Remediation |
| --- | --- | --- | --- |
| **HIGH** | Global `UNIQUE` constraints on business codes | `server/db.ts` defines global `UNIQUE` on `projects.code`, `partners.code`, `invoices.number`, `expenses.reference`, `stock_products.sku`, `purchase_orders.number`, `employees.employee_code`, `assets.code`, `contracts.reference`, `journal_entries.entry_number`. | Execute an additive SQLite table-rebuild migration to composite `UNIQUE(company_id, <code>)` so two tenants can manually pick the same SKU/code safely. |
| **HIGH** | No external Algerian CPA sign-off | SCF/G50/CNAS/IRG defaults are implemented and tested in code, not audited externally. | Engage a licensed Algerian *expert-comptable* / commissaire aux comptes to sign off on chart of accounts, G50 mapping, payroll deductions, and rounding rules. |
| **HIGH** | Unverified native release artifacts in this workspace | Container lacks Java/Gradle/Android SDK and Rust/Cargo/Tauri; only Node.js/Web checks can execute here. | Run `.github/workflows/ci.yml`, `release.yml`, and `verify-windows-installer.yml` in GitHub Actions to produce signed Windows `.exe`/MSI and Android APK/AAB binaries, then smoke-test on real devices. |
| **MEDIUM** | Large JSON base64 upload footprint | `15mb` JSON payload handling increases peak RAM usage on 4 GB RAM Windows servers. | Migrate document/photo uploads to streaming `multipart/form-data` with disk temp storage and explicit size limits. |
| **MEDIUM** | Monolithic route & UI files | `server/routes/operations.ts` (**3,400 lines**), `src/components/modules/AdminModule.tsx` (**2,408 lines**), `server/db.ts` (**1,594 lines**), `server/routes/admin.ts` (**1,348 lines**). | Split into domain-scoped routers/components (`finance`, `stock`, `hr`, `admin/diagnostics`, `admin/users`) to reduce regression risk and improve due-diligence maintainability. |
| **MEDIUM** | Android feature parity gap | Android companion covers core field workflows & outbox, not full SCF accounting / G50 / reconciliation / company switching. | Add read-only KPI summaries, company selector, and approval workflows first before considering complex accounting screens on mobile. |
| **STRATEGIC** | Commercial proof / traction | No verified production revenue, customer logos, or signed SLA contracts exist in the repository. | Run 3–5 paid pilot deployments with Algerian industrial/coating contractors before pursuing strategic buyers or enterprise pricing. |

---

## 6. Milestone-Based Acquisition Readiness Roadmap

### Phase 1 — Technical & Compliance Hardening (30 Days)
- Complete additive migration to composite `UNIQUE(company_id, code)` constraints.
- Obtain external Algerian CPA review and written checklist sign-off for SCF/G50/payroll defaults.
- Run full CI workflows on GitHub to build, sign, and verify the Windows installer and Android APK.
- Decompose `operations.ts` and `AdminModule.tsx` into modular sub-files without changing API contracts.

### Phase 2 — Commercial Proof & Operations (60–90 Days)
- Onboard 3–5 pilot industrial/construction SMEs under written agreements and track onboarding time, support tickets, and backup recovery drills.
- Stream large document/photo uploads via multipart transport and verify peak memory under concurrent LAN usage.
- Add automated nightly off-site encrypted backup verification (restoring to a scratch DB periodically).
- Prepare legal commercial pack: EULA, SaaS MSA, DPA, pricing sheet, and support SLA.

### Phase 3 — Expansion & Strategic Value (6–12 Months)
- Build one real second country localization pack (e.g., `FR` PCG/CA3/FEC) with a local CPA **only after** `DZ` achieves repeatable retention.
- Expand Android parity (company switcher, offline conflict inbox, executive KPI dashboard).
- Document API OpenAPI spec, clean architecture diagram, and reproducible DR runbook for M&A technical due diligence.

---

## 7. Verification Status in This Container

- **Automated tests (`npm test`):** Verified green (`150` tests across unit & integration suites — exact final run recorded at turn completion).
- **Type checking & Web/Server build:** Verified via `compile_applet` and `lint_applet`.
- **Native Windows (Tauri/Rust) & Android (Gradle/Kotlin) builds:** **Not executed here** (toolchains unavailable in container); must be built and verified via GitHub Actions or a developer workstation with SDKs installed.
- **Git commits/pushes:** **Not executed here** (workspace has no `.git` directory).
