# REVÊTEMENT ERP — Master Implementation Roadmap

This roadmap tracks controlled, additive implementation phases preserving 100% of existing working data, authentication, synchronization, Windows packaging, and Android compatibility.

## Migration & Rollback Strategy
- All SQLite schema changes in `server/db.ts` are strictly **additive** (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN` via idempotent `ensureColumn`).
- No destructive `DROP TABLE`, `DELETE`, or data reinterpretation migrations.
- Before upgrading production databases, run an online backup (`POST /api/admin/backups`), verify integrity (`POST /api/admin/backups/:fileName/verify`), and retain the generated `pre_restore` snapshot before any rollback.

## Phases

| Phase | Scope | Status | Verification Gate |
| --- | --- | --- | --- |
| **Phase 0** | Complete repository audit, `MASTER_AUDIT.md`, `MASTER_ROADMAP.md`, `FEATURE_MATRIX.md`, `INTEGRATION_MAP.md`, `MOBILE_FEATURE_MATRIX.md`, `DEVELOPMENT_PROGRESS.md` | **DONE_VERIFIED** | Baseline `npm test` (110/110) + source audit |
| **Phase 1** | Security & data integrity: CSV formula injection fix, financial hard-delete guards, invoice cancel/reversal workflow, enriched audit trail (`prev/new/session/company`), `GET /api/auth/permissions` | **DONE_VERIFIED** | `server/tests/enterprise-accounting-tax.test.ts` + security suites |
| **Phase 1B** | Optional TOTP 2FA, AES-256-GCM encrypted backup export, backup retention policy UI, automated restore test action | **MISSING** | Dedicated unit + restore integration tests |
| **Phase 2** | Offline-first hardening: v2 sync protocol, restart replay idempotency, conflict preservation, backup tamper detection | **DONE_VERIFIED** | `server/tests/offline-sync.test.ts` + `server/tests/offline-recovery.test.ts` |
| **Phase 3** | General double-entry accounting (Algerian SCF): Chart of accounts (Classes 1–7), journal entries, period closing, reversals, Trial Balance, General Ledger, Financial Statements | **DONE_VERIFIED** | `src/domain/accounting.test.ts` + API tests |
| **Phase 4** | Algerian Fiscal & Tax Engine: versioned `tax_rules`, fiscal profile (`REEL_TVA`/`IFU`/`EXEMPT`), G50 preview & declaration workflow (marked `REQUIRES_PROFESSIONAL_VALIDATION`) | **DONE_VERIFIED** | `src/domain/algerianTax.test.ts` + API tests |
| **Phase 5** | ERP Integration & Payroll (v1.3.0): PO→Stock→Expense→Project cost sync, `TRANSFER` stock movement, idempotent customer & supplier payments, attendance, configurable payroll engine, 5-sheet XLSX payroll workbook | **IN_PROGRESS** | `src/domain/payroll.test.ts` + `server/tests/erp-integration-payroll.test.ts` |
| **Phase 6** | Economic & Strategic Management (`Pilotage Économique`): project profitability breakdown (materials + approved expenses + payroll) | **PARTIAL** | Formula tests + real-data verification |
| **Phase 7** | Commercial & Procurement: supplier payables ledger, quotes/invoices on Android, goods receipt linking | **IN_PROGRESS** | End-to-end commercial/stock integration tests |
| **Phase 8** | Industrial Operations & Optional Manufacturing: Gantt timeline, coating thickness/batch tracking, optional BOM | **MISSING** | Workflow + RBAC tests |
| **Phase 9** | Legal/Administrative (tenders, mail log, guarantees), HSE (incidents, PPE), Fleet (fuel, depreciation) | **PARTIAL** | Module tests + expiry reminder checks |
| **Phase 10** | Multi-company SQLite isolation (`company_id` enforced on accounting, tax, finance, sync, payroll, supplier payments) | **PARTIAL (Foundation Verified)** | `server/tests/multi-company-isolation.test.ts` |
| **Phase 11** | Unified 8-group web navigation IA + Android native expansion (`FinanceScreen` payment & invoice creation modals, payroll/supplier APIs) | **IN_PROGRESS** | Web verified; Android static only (no SDK in sandbox) |
| **Phase 12** | Release `1.3.0` gate: full regression, CI Windows `.exe` & Android `.apk` builds, signed artifacts | **BLOCKED (Awaiting CI/SDK Builds)** | DO NOT tag/publish until all gates pass |
