# REVÊTEMENT ERP — Product Overview for Potential Partners

**Dossier date:** 29 December 2026  
**Software version reviewed:** 1.4.3  
**Source repository:** https://github.com/lunderclub9-gif/sri1  
**Status:** preliminary overview; commercial and operational diligence is still required.

## Product summary

REVÊTEMENT ERP is a vertical business-management application designed for surface-treatment, painting and industrial-coating businesses. Its intended scope brings together project and job tracking, customer and supplier records, quotations and invoices, purchasing and inventory, scheduling, HR, equipment, documents, reporting and administration.

The product is structured around a central server with three client experiences: a Windows desktop application, a native Android companion and an installable web PWA.

## Intended market

- Industrial and building painting contractors.
- Sandblasting, sanding and surface-preparation businesses.
- Resin, epoxy and protective-coating companies.
- Workshops and contractors managing multiple activities, projects, teams and equipment.

## Functional scope represented in the repository

- Dashboard, KPIs and reminders.
- Projects, job phases, progress and work logs.
- CRM for customers and suppliers; contracts and linked documents.
- Quotations, invoices, partial payments, expenses and accounts.
- Materials, stock thresholds, stock movements and purchasing.
- Planning, tasks, calendar and notifications.
- Employee records, contracts, leave and restricted HR documents.
- Vehicles, equipment and maintenance history.
- Document upload, classification, search, preview, versioning and archive.
- User roles, device/session administration, audit log and backups.
- Reporting and CSV / Excel exports.

The Android application is a companion with a defined mobile scope; it should not be represented as feature-identical to the Windows ERP.

## Technology

React 19, TypeScript, Vite 8, Tailwind CSS v4, Express 4, Node.js 22+, SQLite through Node's built-in `node:sqlite`, Tauri v2 for Windows, Kotlin / Jetpack Compose for Android, and a web PWA.

Supabase migration files exist in the repository, but their presence is not evidence of a currently deployed Supabase production environment. The documented default data mode is SQLite.

## Evidence and limitations

The repository contains application source, automated tests and GitHub Actions workflows. The preparation branch's Web/Server verification job completed successfully, including dependency installation, npm audit, lint, tests and production build. Other Windows and Android workflow jobs must be checked for their final conclusions before making release claims.

The following are **not** asserted: paying customers, revenue, commercial traction, independent customer deployments, SLA, security certification, regulatory certification, or production-scale multi-tenant SaaS readiness. A successful CI build does not prove installation and day-to-day operation on customer devices.

## Potential partner profile

Potentially relevant parties include ERP vendors, industrial/BTP software integrators, SME software providers and digital-services companies with product, hosting, security and customer-support capabilities.

A partner should be able to own or operate hosting, support, maintenance, updates, security response and go-to-market activities.

## Transaction discussion

The project owner is exploring a rights sale or a structured handover to an experienced operator. The exact IP scope, third-party components, warranties, transition assistance, payment terms and legal structure must be reviewed and agreed before any transfer.

**Contact details:** to be completed before external circulation.
