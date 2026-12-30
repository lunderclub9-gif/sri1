# REVÊTEMENT — Industrial Surface-Treatment ERP & Mobile ERP

**REVÊTEMENT** is a full-stack business management ERP designed for industrial surface-treatment and coating operations (**Résine**, **Époxy**, **Sablage**, **Peinture industrielle**, **Ponçage**, and dynamic custom activities). It delivers a cohesive enterprise experience across **Windows Desktop**, a native **Android Mobile companion (Kotlin / Jetpack Compose)**, and an installable **Web PWA** backed by a single authoritative server and database.

All business logic, calculations, monitoring checks, and reporting are **100% deterministic**—built with explicit rules, exact integer arithmetic, and SQL. No AI models or external LLM calls are used anywhere in the application.

---

## Key Features

### Desktop ERP & Full Mobile ERP
- **Unified Dual-Platform Experience**: Full desktop command workspace on large screens, a native Android companion with a defined mobile scope, and a touch-first responsive web experience with a 5-item bottom bar (`Accueil`, `Alertes`, `Tâches`, `Agenda`, `Modules`) and an RBAC-filtered **Modules Hub** providing access to every ERP module on Android.
- **Offline Queue & Sync Boundaries**: Tasks, field notes, and calendar events support idempotent offline queuing via an outbox; financial transactions, stock updates, approvals, contracts, and administration strictly require live server confirmation.
- **Dual Theme & Localization**: Dark and light themes with semantic CSS tokens, French primary UI with English toggle (`FR` / `EN`), and installable Progressive Web App (PWA) manifest + service worker.

### Core Business Modules
- **Command Center / Dashboard**: Customizable widgets (show/hide and reorder persisted per user), KPIs, automated deadline alerts summary, and 6-month revenue vs. expense cashflow chart.
- **Alerts & Reminder Rules Engine**: Scheduled deterministic checks (runs at boot and every 15 minutes) monitoring vehicle maintenance, technical inspections, insurance, contracts, CDD/mission end dates, expiring documents, low stock, unpaid invoices, and overdue tasks. Deduplicated notifications with configurable thresholds, priorities, and repeat intervals.
- **Projects & Workshops**: Multi-activity project sequencing, phases with progress sliders, quality & safety checklists, daily work logs, cover photos, and exact cost/revenue attribution without double-counting.
- **Contracts & Agreements**: Client, supplier, insurance, maintenance, lease, and subcontract tracking with renewal notice alerts, auto-renew flags, one-click renewal workflow, CSV export, and linked documents.
- **Customers & Suppliers (CRM)**: Full partner directory, contact details, tax IDs (NIF), volumes, balances, search/filters, CSV export, and linked documents.
- **Finance & Billing**: Quotations, invoices, partial payments, expenses (with auto-created approval requests), bank/cash accounts, and print-ready invoice previews calculated in exact integer minor units (`centimes` of DZD) using half-up rounding for HT, TVA, and TTC.
- **Stock & Procurement**: Materials catalog, available/reserved quantities, minimum stock thresholds, stock movements, and purchase workflows.
- **Planning & Tasks**: Task lifecycle tracking, priorities, calendar events, and quick actions synchronized between desktop and mobile.
- **Human Resources (HR)**: Employee profiles, contract types and end-date alerts, leave/absence create–approve–reject workflow, and restricted HR documents.
- **Vehicles & Equipment (Assets)**: Fleet registry with registration numbers, technical inspection dates, insurance expiry, maintenance logging (with next scheduled date), and linked documents.
- **Integrated Document Management**: Upload, classify, search, filter (including expiring-only and trash), tag, edit metadata, replace with **version history**, inline authorized blob preview (PDF/images), download, and print. Available directly inside Projects, CRM, Finance, Contracts, HR, and Assets via a slide-over drawer.
- **Reports & Multi-Format Exports**: 6-tab analytics (Activities, Projects, Cashflow, Contracts, Stock, Fleet & Maintenance) with genuine server-generated multi-sheet **Excel (`.xlsx`)** export via `exceljs`, per-tab CSV export, and print/PDF support.
- **Administration & Backups**: Company settings editor, dynamic industrial activity management, user/role/session controls, audit log, configurable automatic backups, and manual backup download & restore.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Recharts, Lucide Icons, `vite-plugin-pwa`
- **Backend**: Express 4 running on Node.js (`server.ts` mounts Vite middleware in dev and serves `dist/` in production), `zod` validation, `exceljs` for server-side `.xlsx` generation
- **Database**: Built-in `node:sqlite` (`./data/revetement.sqlite` with additive migrations and idempotent seeding). Future Supabase schema migrations are also staged under `/supabase/migrations`.
- **Testing**: Node's built-in test runner (`node:test`) executed via `tsx`

---

## Project Structure

```text
├── server.ts                  # Express + Vite server entry point & scheduler startup
├── server/
│   ├── auth.ts                # Session auth, password hashing & RBAC middleware
│   ├── db.ts                  # SQLite schema, additive migrations & seed data
│   ├── monitor.ts             # Scheduled deterministic reminder & auto-backup engine
│   └── routes/                # REST API routers (admin, auth, contracts, core, documents, operations)
├── src/
│   ├── App.tsx                # App shell, navigation, global search & mode switcher
│   ├── api/client.ts          # Authorized fetch, file download & blob preview helpers
│   ├── domain/                # Pure business logic & unit tests (finance, rbac, reminders, sync, workflow)
│   ├── i18n/strings.ts        # FR / EN UI strings and status labels
│   ├── types/domain.ts        # Shared TypeScript domain interfaces
│   └── components/
│       ├── companion/MobileCompanion.tsx   # Full mobile ERP & offline companion
│       ├── EntityDocumentsDrawer.tsx       # Reusable linked documents slide-over
│       ├── ui/Primitives.tsx               # Shared design system primitives
│       └── modules/                        # 13 ERP modules (Dashboard, Projects, Contracts, CRM, Finance, ...)
├── docs/                      # Architecture, user/admin guides (FR), backup & traceability docs
├── supabase/migrations/       # Migration files for optional future Supabase deployment
└── vite.config.ts             # Vite & PWA Workbox configuration
```

---

## Release Deployment Configuration

Official Windows and Android release builds read the customer server URL from the GitHub Actions repository variable `REVETEMENT_DEFAULT_SERVER_URL`.

- Set it to the public HTTPS origin for the server that this specific distribution should use (for example, `https://erp.example.com`).
- The generated Windows installer and Android APK start with that server preconfigured and probe `/api/health` automatically.
- A user can still change the saved server later through the supported administration/settings flow.
- If you intentionally build locally without this variable, first-run server setup remains available.
- This URL is public client configuration, not a secret. Never put zrok account tokens, passwords, or private keys in it.

Use a separate value for each customer deployment. Do not distribute multiple independent companies against one shared SQLite database.

---

## Getting Started

### Prerequisites
- **Node.js 22+** (required for built-in `node:sqlite` and `node:test`)
- **npm**

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Optional)
Copy `.env.example` to `.env` if you want to customize server settings:

```bash
cp .env.example .env
```

Key variables in `.env.example`:
- `REVETEMENT_PORT` — Server port (defaults to `3000`).
- `REVETEMENT_DATA_DIR` — Directory for the SQLite database, uploads, and backups (defaults to `./data`).
- `REVETEMENT_OWNER_PASSCODE` / `REVETEMENT_SESSION_SECRET` — Optional overrides for owner bootstrap and session signing.
- `APP_URL` — Public URL of the deployed application.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` — Reserved for future Supabase migration (not required for local SQLite mode).

### 3. Run in Development
```bash
npm run dev
```
The server starts on `http://localhost:3000`, runs additive database migrations, starts the background monitoring scheduler, and serves the app.

### 4. Build & Run for Production
```bash
npm run build
npm start
```

### 5. Run Tests & Type Checks
```bash
# Run all unit tests (including reminder rules)
npx tsx --test src/domain/*.test.ts

# Or run the package.json test script
npm test

# TypeScript check
npm run lint
```

---

## Security & Role-Based Access Control

- **Server-Side RBAC**: All roles (`OWNER`, `ADMIN`, `MANAGER`, `SUPERVISOR`, `ACCOUNTANT`, `EMPLOYEE`) are enforced on every protected API endpoint—UI visibility is never treated as security.
- **File & Backup Confinement**: Document uploads, version downloads, and database backups validate allowed file types and restrict file paths strictly to their dedicated server directories.
- **Safe File Previews**: Protected PDFs and images are fetched via authenticated `Authorization` requests into temporary browser Blob URLs (no bearer tokens exposed in URLs).
- **Restricted HR Data**: Documents marked `RESTRICTED_HR` and HR management endpoints are limited strictly to authorized roles (`OWNER` and `ADMIN`).
- **Audit Logging**: Sensitive mutations, approvals, contract actions, rule changes, deletions, and monitoring runs are recorded in the audit log.

---

## Backups & Data Persistence

- By default, all persistent data is stored in `./data/revetement.sqlite` alongside uploaded document binaries and backup snapshots.
- Backups can be triggered manually, downloaded, restored (with confirmation), or scheduled automatically at a configurable interval under **Administration → Entreprise**.
- See [`docs/BACKUP_RESTORE.md`](docs/BACKUP_RESTORE.md) for recovery procedures.

---

## Partner & Acquisition Materials

- [Présentation produit — Français](docs/BUYER_BRIEF_FR.md)
- [Product overview — English](docs/BUYER_BRIEF_EN.md)
- [Script de démonstration commerciale](docs/DEMO_SCRIPT_FR.md)
- [Checklist de due diligence](docs/BUYER_DILIGENCE_CHECKLIST.md)

These materials describe the repository scope and known validation limits. They do not claim paying customers, revenue, certifications, independent deployments or production-scale SaaS readiness.

## Additional Documentation

- [`docs/OPERATIONS_AND_HANDOVER_GUIDE.md`](docs/OPERATIONS_AND_HANDOVER_GUIDE.md) — guide complet d’exploitation, installation Windows, serveur, zrok, sauvegardes, mises à jour, publication et migration.

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System architecture overview
- [`docs/USER_GUIDE_FR.md`](docs/USER_GUIDE_FR.md) — French user guide
- [`docs/ADMIN_GUIDE_FR.md`](docs/ADMIN_GUIDE_FR.md) — French administrator guide
- [`docs/BACKUP_RESTORE.md`](docs/BACKUP_RESTORE.md) — Backup and restore runbook
- [`docs/TRACEABILITY_MATRIX.md`](docs/TRACEABILITY_MATRIX.md) — Specification traceability matrix
