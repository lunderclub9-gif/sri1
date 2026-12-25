# REVÊTEMENT ERP — Verified Feature Matrix

Classifications:
- **A** — Existing and verified working (backed by code + passing tests)
- **B** — Existing but incomplete
- **C** — Existing but defective (being remediated)
- **D** — Missing and required
- **E** — Optional advanced functionality
- **F** — Requires legal or qualified Algerian accountant/tax professional validation

| Module / Capability | Class | Key Files | DB Tables | APIs | Tests | Notes / Next Step |
| --- | --- | --- | --- | --- | --- | --- |
| Auth (scrypt, sessions, logout, revocation, CSRF, rate limit) | **A** | `server/auth.ts`, `server/routes/auth.ts`, `server/security.ts` | `users`, `sessions` | `/api/auth/*` | `remote-security.test.ts`, `stability-security.test.ts` | Add optional 2FA (TOTP) in Phase 1B |
| RBAC (6 roles, server-enforced matrix) | **A** | `src/domain/rbac.ts`, `server/auth.ts` | `users` | All protected routes | `src/domain/rbac.test.ts`, `stability-security.test.ts` | Adding `GET /api/auth/permissions` |
| Audit Trail | **B** | `server/db.ts`, `server/routes/admin.ts` | `audit_events` | `/api/admin/overview` | `admin-users.test.ts` | Upgrading with `prev/new/session/company` columns |
| Backups & Restore (SHA-256 manifest + uploads + `pre_restore`) | **A** | `server/db.ts`, `server/routes/admin.ts` | `backup_records` | `/api/admin/backups/*` | `integration.test.ts`, `clean-install.test.ts` | Add AES-256-GCM encryption & scheduled restore test in Phase 1B |
| CSV Exports | **A** | `src/api/client.ts` | — | Client helper | `enterprise-accounting-tax.test.ts` | Formula injection (`=+-@`) neutralized & tested |
| Offline-First Sync v2 (outbox, idempotency, conflict resolution, pull) | **A** | `server/routes/sync.ts`, `src/domain/sync.ts`, `src/services/offlineStore.ts`, `android/.../OfflineOutbox.kt`, `LocalSnapshotStore.kt` | `sync_operations`, `sync_conflicts` | `/api/sync/*` | `offline-sync.test.ts`, `src/domain/sync.test.ts` | Extend to offline accounting/tax read cache |
| Notifications & Auto-Reminders (13 rules, quiet hours, boot receiver) | **A** | `server/monitor.ts`, `src/domain/reminders.ts`, `NotificationsModule.tsx`, `android/.../notify/*` | `notifications`, `notification_rules`, `user_notification_preferences`, `notification_deliveries`, `monitor_runs` | `/api/notifications/*` | `notifications.test.ts`, `reminders.test.ts` | Add tax & payroll deadline rules in Phase 4/5 |
| Projects, Activities, Phases, Inspections, Work Logs | **A** | `server/routes/core.ts`, `ProjectsModule.tsx`, `PlanningModule.tsx` | `projects`, `activities`, `project_activities`, `project_phases`, `inspections`, `work_logs` | `/api/projects/*`, `/api/activities/*` | `integration.test.ts`, `workflow.test.ts` | Gantt & change orders in Phase 8 |
| CRM (Clients & Suppliers) | **A** | `server/routes/core.ts`, `CrmModule.tsx` | `partners` | `/api/partners/*` | `integration.test.ts` | Leads/opportunities in Phase 7 |
| Contracts & Renewals | **A** | `server/routes/contracts.ts`, `ContractsModule.tsx` | `contracts` | `/api/contracts/*` | `business-transformation.test.ts` | Link bank guarantees in Phase 9 |
| Quotes, Invoices, Payments, Expenses, Supplier Payables | **A** | `server/routes/operations.ts`, `src/domain/finance.ts`, `FinanceModule.tsx` | `invoices`, `payments`, `expenses`, `supplier_payments`, `bank_accounts` | `/api/finance/*` | `finance.test.ts`, `erp-integration-payroll.test.ts` | Idempotent customer/supplier payments + controlled `/cancel` |
| General Double-Entry Accounting (SCF) | **A** | `src/domain/accounting.ts`, `server/routes/accounting.ts`, `FinanceModule.tsx` | `accounting_accounts`, `accounting_periods`, `journal_entries`, `journal_lines` | `/api/accounting/*` | `accounting.test.ts`, `enterprise-accounting-tax.test.ts` | Double-entry, period locks, extourne reversal verified |
| Algerian Tax & Fiscal Engine (`G50`, `TVA`, `IBS`, `IRG`, `IFU`) | **A / F** | `src/domain/algerianTax.ts`, `server/routes/tax.ts`, `FinanceModule.tsx` | `tax_rules`, `tax_declarations` | `/api/tax/*` | `algerianTax.test.ts`, `enterprise-accounting-tax.test.ts` | Calculations marked `REQUIRES_PROFESSIONAL_VALIDATION` (**F**) |
| Stock, Transfers & Purchase Orders | **A** | `server/routes/operations.ts`, `StockModule.tsx` | `stock_products`, `stock_movements`, `stock_transfers`, `purchase_orders` | `/api/stock/*` | `integration.test.ts`, `erp-integration-payroll.test.ts` | PO receipt -> cost snapshot -> APPROVED expense -> project cost sync |
| HR, Attendance, Payroll & 5-Sheet XLSX | **A / F** | `src/domain/payroll.ts`, `server/routes/payroll.ts`, `HrModule.tsx`, `PayrollTab.tsx` | `employees`, `leave_requests`, `employee_attendance`, `payroll_runs`, `payroll_items`, `payroll_payments` | `/api/hr/*` | `payroll.test.ts`, `erp-integration-payroll.test.ts` | No invented CNAS/IRG rates (**F**); 5-sheet ExcelJS export verified |
| Fleet & Assets | **A** | `server/routes/operations.ts`, `AssetsModule.tsx` | `assets`, `maintenance_records` | `/api/assets/*` | `integration.test.ts` | Fuel tracking & depreciation in Phase 9 |
| Documents & Versioning + Camera Capture | **A** | `server/routes/documents.ts`, `DocumentsModule.tsx`, `CameraCaptureModal.tsx` | `documents`, `document_versions` | `/api/documents/*` | `integration.test.ts`, `excel-security.test.ts` | Legal archive (RC/NIF/NIS/tenders) in Phase 9 |
| Reports & Excel Export | **A** | `server/routes/admin.ts`, `ReportsModule.tsx` | Reads all ERP tables | `/api/reports/*` | `excel-security.test.ts` | Add SCF & G50 exports in Phase 5 |
| Global Search | **A** | `server/routes/core.ts`, `GlobalSearch.tsx` | Cross-module query | `/api/search` | Covered in integration | Extend to journal entries & tax declarations in Phase 11 |
| Android Native App (`dz.revetement.companion`) | **B (IMPLEMENTED_NOT_VERIFIED)** | `android/app/src/main/java/dz/revetement/companion/*` | Room/Prefs/LocalSnapshotStore/OfflineOutbox | Same REST API (Bearer) | `AndroidUpdateManagerTest.kt` | Added Encaisser, Devis/Facture, Annuler modals + supplier/payroll APIs; APK needs JDK/SDK CI |
| Windows Desktop App (Tauri v2) | **B (CI build)** | `src-tauri/*`, `deploy/windows/*` | Same backend SQLite | Same REST API | `desktop-cors.test.ts` | `.exe` build requires Rust/Cargo/NSIS (CI) |
| Multi-Company SQLite Isolation | **A** | `server/routes/companies.ts`, `server/auth.ts`, `server/db.ts` | `companies`, `company_memberships`, `company_id` columns | `/api/companies/*` | `multi-company-isolation.test.ts` | Active company scoping enforced across finance, stock, HR & payroll |
| Perpetual Licensing System | **E** | — | — | — | — | Scheduled Phase 10 |
| Manufacturing (BOM / Work Orders) | **E** | — | — | — | — | Scheduled Phase 8 |
| HSE (Incidents / PPE / Risk) | **D** | — | — | — | — | Scheduled Phase 9 |
| Legal & Public Procurement | **D** | — | — | — | — | Scheduled Phase 9 |
| Customer / Supplier Portals | **E** | — | — | — | — | Scheduled Phase 11 |
