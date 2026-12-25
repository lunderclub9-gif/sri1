# REVÊTEMENT ERP — Module Integration Map (v1.3.0 Roadmap)

This document maps how business modules interact across SQLite transactions, REST APIs, offline sync, and notifications.

## 1. End-to-End Business Workflows

| Workflow | Trigger | Atomic Updates | Status |
| --- | --- | --- | --- |
| **Purchasing materials for a project** | `POST /api/stock/purchase-orders` → `POST /api/stock/purchase-orders/:id/receive` | 1. Mark PO `RECEIVED`<br>2. Increment `stock_products.available_qty`<br>3. Insert `stock_movements (kind='IN', unit_cost_minor, supplier_id, purchase_order_id, project_id)`<br>4. Create linked `expenses (status='APPROVED', supplier_id, project_id)`<br>5. Save `purchase_orders.expense_id`<br>6. Sync `projects.actual_cost_minor` (if linked to a project) | **Upgrading in Batch 2** (previously stopped at step 2–3 without expense/cost snapshot) |
| **Paying a supplier invoice / expense** | `POST /api/finance/supplier-payments` | 1. Validate `company_id`, remaining payable, and bank/cash account<br>2. Insert `supplier_payments` (with `Idempotency-Key` support)<br>3. Deduct `bank_accounts.balance_minor`<br>4. Update `expenses.paid_minor` (mark `PAID` when settled) and `purchase_orders.paid_minor`<br>5. Log `SUPPLIER_PAYMENT_RECORDED` audit event | **Implementing in Batch 2** |
| **Using materials on a project** | `POST /api/stock/movements (kind='OUT')` | 1. Verify `available_qty >= quantity`<br>2. Decrease `stock_products.available_qty`<br>3. Record `stock_movements (unit_cost_minor` snapshot + `project_id`)<br>4. Recalculate `projects.actual_cost_minor`<br>5. Trigger low-stock/stock-out monitoring | **Upgrading in Batch 2** (adding project cost sync + `TRANSFER` between warehouses) |
| **Receiving a customer payment** | `POST /api/finance/payments` | 1. Verify `Idempotency-Key`, `company_id`, invoice type (`INVOICE`, not `CANCELLED`), and `amount <= remaining`<br>2. Insert `payments`<br>3. Update `invoices.paid_minor` & status (`PARTIAL`/`PAID`/`OVERDUE`)<br>4. Increment `bank_accounts.balance_minor`<br>5. Log audit event | **Hardening in Batch 2** (adding `Idempotency-Key` + `company_id` check) |
| **Paying an employee (Attendance → Payroll)** | `POST /api/hr/attendance` → `POST /api/hr/payroll/runs` → `POST /api/hr/payroll/items/:id/pay` | 1. Record daily presence/absence/hours/overtime<br>2. Compute monthly payroll (`base + overtime + bonus - advance - deduction - optionalSocialEstimate`)<br>3. Record partial/full payment atomically (`payroll_payments`)<br>4. Deduct `bank_accounts.balance_minor`<br>5. Create linked `SALAIRE` expense<br>6. Update `payroll_items.paid_minor` & status (`UNPAID`/`PARTIAL`/`PAID`)<br>7. Export 5-sheet XLSX workbook | **Implementing in Batch 3** |
| **Quote → Invoice / Project** | `POST /api/finance/invoices/:id/convert` | 1. Copy verified integer HT/TVA/TTC lines<br>2. Mark quote `CONVERTED`<br>3. Optionally create draft project with phases & inspections | **DONE_VERIFIED** |
| **Offline Sync v2** | `GET /api/sync/pull`, `POST /api/sync/push` | Idempotency keys (`sync_operations`), server-only rejection for finance/stock/approval/payroll, optimistic conflict detection (`sync_conflicts`), company-scoped pull | **DONE_VERIFIED** |

## 2. Shared Source of Truth Rules
- **No duplicate databases**: Web, Windows (Tauri v2), and Android native share the exact same REST API and SQLite database (with optional Supabase Cloud mirror).
- **Integer centime math**: All financial, stock-cost, and payroll calculations use integer centimes (`*_minor`) and `roundHalfUp` to eliminate floating-point drift.
- **No invented statutory rates**: Social/tax deductions in payroll default to `0` unless explicitly configured and remain flagged `REQUIRES_PROFESSIONAL_VALIDATION`.
- **Idempotency**: Sensitive financial, payment, and offline push mutations respect `Idempotency-Key` headers backed by `sync_operations`.
