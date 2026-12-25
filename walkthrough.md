# Security Summary

This walkthrough summarizes the security hardening, double-entry Algerian SCF accounting foundation, and centralized Algerian fiscal/tax preparation module added to **REVÊTEMENT ERP**.

| Area | Status | Summary |
| :--- | :--- | :--- |
| **CSV spreadsheet export formula protection** | Resolved | Exported `neutralizeCsvCell` in `src/api/client.ts` and applied it to every exported cell inside `downloadCsv` so leading `=`, `+`, `-`, `@`, `\t`, or `\r` characters are prefixed with `'`, preventing formula execution when opening exported CSV files in Excel or LibreOffice. |
| **Finalized financial record safeguards** | Resolved | `DELETE /api/finance/invoices/:id` now blocks deletion of `PARTIAL` and `CANCELLED` invoices (in addition to `PAID` and `CONVERTED`). `DELETE /api/finance/expenses/:id` now blocks deletion of `APPROVED` and `PAID` expenses (`409 Conflict`), guiding users toward reversal entries instead of destructive removal. UI delete controls in `FinanceModule.tsx` match these server rules. |
| **Invoice cancellation reversal workflow** | Resolved | Added `POST /api/finance/invoices/:id/cancel` requiring `finance:edit` permission and a mandatory reason (minimum 3 characters). Paid, converted, and already-cancelled invoices are rejected. Each cancellation preserves the original invoice record and logs an `INVOICE_CANCELLED` audit event. |
| **Audit trail enrichment** | Resolved | Extended `audit_events` additively with `company_id`, `session_id`, `prev_value_json`, and `new_value_json` columns. Extended `logAudit()` backwards-compatibly to record session context and structured before/after payloads across cancellations, SCF entries, reversals, period closures, tax profile updates, and declaration status transitions. |
| **Server-side RBAC enforcement on new modules** | Resolved | All `/api/accounting/*` and `/api/tax/*` endpoints require valid session authentication and explicit permission checks (`finance:view`, `finance:create`, `finance:approve`, `admin:manage`). Added `GET /api/auth/permissions` so clients can read authoritative role permissions from the server. |
| **Double-entry immutability & closed periods** | Resolved | SCF journal entries use exact integer centimes, enforce balanced debits and credits inside atomic `BEGIN IMMEDIATE` SQLite transactions, reject entries into `CLOSED` periods (`409 Conflict`), and correct posted entries exclusively through mirrored reversal counter-entries (`POST /api/accounting/entries/:id/reverse`). |
| **Existing baseline controls verified** | Verified | Codebase review confirmed parameterized SQL queries, `scrypt` password hashing with `timingSafeEqual`, `HttpOnly` session cookies with dual-layer Origin/HMAC CSRF checks, global API rate limiting, `trust proxy` hardening, magic-byte upload validation, path traversal confinement, and SHA-256 backup manifests with pre-restore snapshots. |
| **Multi-company isolation foundation** | Resolved (Scoped Modules) | Added `companies`, `company_memberships`, and `company_id` columns/indexes across core SQLite tables, derived active company strictly server-side from `sessions.company_id` (`getActiveCompanyId(req)`), and added `/api/companies` create/list/switch/member routes with `OWNER` enforcement. Scoped accounting, tax/G50, core finance summary/invoice/expense mutations, and sync pull/push/conflicts by active company ID. Remaining search/export routes (`core.ts`, `admin.ts`) and composite PKs for `accounting_accounts`/`accounting_periods` are noted as follow-up work. |
| **Offline restart replay & backup verification** | Verified | `POST /api/sync/push` enforces idempotency keys across full SQLite restarts, rejects offline financial/stock/approval/payroll actions with `POLICY_REJECTED`, and records `OPEN` conflicts on version mismatch without overwriting server records. Hardened `verifyBackupIntegrity()` to catch corrupt non-SQLite archives and return `valid: false` so `restoreFromBackup()` always refuses tampered backups before touching live data. |
| **Transitive dependency advisories (`bun audit`)** | Needs Follow-Up | `bun audit` reported 3 moderate transitive advisories in `glob` (`11.1.0`, `7.2.3`) and `minimatch` (`10.2.6`, `5.1.9`, `3.1.5`) via `vite-plugin-pwa > workbox-build` and `exceljs > archiver`. Monitor upstream releases before upgrading to avoid breaking bundler or Excel export compatibility. |

---

## PoC Verification

All checks below were executed against an isolated temporary SQLite workspace (`REVETEMENT_DATA_DIR`) in `server/tests/enterprise-accounting-tax.test.ts`, plus unit suites `src/domain/accounting.test.ts` and `src/domain/algerianTax.test.ts`:

1. **Spreadsheet formula injection input (`=SUM(A1:A5)`, `+cmd|"/C calc"!A0`, `-1+2`, `@HYPERLINK(...)`, `\t=1+1`)**:
   - Passed through `neutralizeCsvCell` and verified prefixed with a single quote (`'`), while regular labels (`Facture normale`) and numbers (`12500`) remain unchanged.
2. **Unauthorized `EMPLOYEE` access to accounting & tax APIs**:
   - `GET /api/auth/permissions` returns `role: "EMPLOYEE"` with no `finance` permission grant.
   - `GET /api/accounting/entries`, `GET /api/tax/g50-preview?month=2026-04`, and `POST /api/accounting/entries` all returned `403 Forbidden`.
3. **Unbalanced journal entry & closed period rejection**:
   - Posting `411` debit `119000` against `704` credit `100000` returned `400 Bad Request`.
   - Posting a balanced entry in `2026-03` after `POST /api/accounting/periods/2026-03/close` returned `409 Conflict`.
4. **Immutable reversal (`Extourne`) & trial balance verification**:
   - Reversing a posted sales entry created a linked counter-entry, marked the original `REVERSED`, rejected a duplicate reversal with `409 Conflict`, and netted the period trial balance to `0` while keeping `isBalanced: true`.
5. **Hard-delete safeguard & enriched audit event**:
   - Cancelling an invoice via `POST /api/finance/invoices/:id/cancel` succeeded, subsequent `DELETE /api/finance/invoices/:id` returned `409 Conflict`, and deleting an `APPROVED` expense returned `409 Conflict`.
   - Direct SQLite inspection confirmed `audit_events` persisted `session_id`, `prev_value_json`, and `new_value_json` for `INVOICE_CANCELLED`.
6. **Real-data Algerian `G50` preparation & regime switch**:
   - Under `REEL_TVA`, `GET /api/tax/g50-preview?month=2026-05` aggregated live invoice TVA (`19 000 DA`) minus approved expense TVA (`380 DA`) and flagged `requiresProfessionalValidation: true`.
   - Invalid declaration status jump `PREPARED -> PAID` returned `409 Conflict`; valid transition `PREPARED -> REVIEWED` returned `200 OK`.
   - Switching `tax_regime` to `IFU` via `PATCH /api/tax/profile` automatically disabled TVA liability calculation (`applicable: false`, `netTvaDueMinor: 0`).
7. **Server-side multi-company isolation (`server/tests/multi-company-isolation.test.ts`)**:
   - Confirmed non-`OWNER` users receive `403` when attempting to create companies, assign memberships, or switch to an unauthorized company.
   - Confirmed Company B sees zero Company A journal entries, trial balance amounts, invoices, G50 totals, tax declarations, or synced notes/tasks, and receives `404` when targeting Company A IDs directly.
   - Confirmed `audit_events` stores the accurate `company_id` for both companies.
8. **Offline restart replay & backup tamper detection (`server/tests/offline-recovery.test.ts`)**:
   - Persisted queued offline ops on disk, closed and reopened SQLite, replayed the queue once (`SYNCED`) and a second time (`DUPLICATE`), confirmed server-only actions return `POLICY_REJECTED`, and confirmed stale `TASK_STATUS` edits record an `OPEN` conflict while leaving the server record intact.
   - Verified clean backup passes `verifyBackupIntegrity()`, tampered backup fails (`valid: false`), and `restoreFromBackup()` rejects the tampered archive without altering the live database.

