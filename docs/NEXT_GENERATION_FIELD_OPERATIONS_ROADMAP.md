# REVÊTEMENT — Next-generation field operations roadmap

> Scope baseline: main at 40331d17d71ff3dcc33edc7a5cbfb4b0f3cff335. This document is a non-destructive implementation plan. It does not claim that the features below are implemented.

## Product direction

Keep the existing ERP, SQLite data, Express API, RBAC, synchronization contracts, Tauri desktop client, and native Android companion. Do not replace the stack or rewrite existing modules. Deliver a unified NOIR IMPÉRIAL design system with premium dark glass surfaces, restrained burgundy/magenta accents, clear typography, accessible contrast, responsive layouts, and a fully designed light theme.

## Existing platform technologies

- Windows desktop: React 19 + TypeScript + Tailwind CSS v4 inside Tauri v2.
- Android: Kotlin + Jetpack Compose + Material 3.
- Backend: Express + SQLite (with existing Supabase migration path).
- Shared contract: authenticated REST API, role checks, idempotency keys, and offline outbox.

Do not introduce a custom programming language. Build reusable design tokens and component primitives in TypeScript/CSS for desktop and Kotlin Compose theme/components for Android. This avoids a costly rewrite and preserves platform-native behavior.

## Current delivery status (PR #31 — not merged)

Implemented in this branch:
- Android project detail now launches the system camera with a scoped FileProvider URI and stores a full-resolution capture in app cache.
- Camera/gallery image payloads are resized and JPEG-compressed before upload, with a client-side 7 MiB payload ceiling.
- Existing authenticated project-document upload API is reused; temporary camera files are deleted after the upload attempt.
- Offline photo queue now stores compressed JPEG binaries as separate app-private files and keeps metadata only in an atomic JSON index (maximum 20 queued photos / 100 MiB total).
- Android camera/gallery uploads receive a stable client document ID; the server returns the existing document on a retry by the same uploader instead of creating a duplicate.
- The existing network-constrained WorkManager worker retries queued photo uploads when connectivity returns.
- HR dashboard now includes workforce summary cards, employee search, status/department filters, and a no-results state.
- Employee create/edit supports assigning an existing project/site through the existing API field; no schema migration is required.

Not yet implemented:
- Offline photo upload queue and multi-photo evidence timeline.
- Server-originated FCM notifications and device-token lifecycle.
- Attendance event capture, daily site reports, and inspection checklists.
- Expanded employee onboarding fields and crew scheduling.

Validation caveats:
- CI must pass on the latest PR head before merge (the latest run is currently in progress).
- Camera capture, device-specific camera behavior, upload, and offline retry still require real-device QA.
- This PR is not a release and does not claim the remaining workstreams are complete.

## Feature workstreams

### 1. People and workforce

- Complete employee onboarding: personal/contact details, role, department, skills, contract dates, emergency contact, profile photo, documents, active/inactive status.
- Employee detail timeline: assignments, attendance, leave, safety training, uploaded documents, and audit history.
- Assign employees and crews to projects, phases, and daily work orders.
- Permission-gate sensitive HR fields and documents; never expose HR data to unauthorized roles.
- Preserve existing employee records and IDs. Prefer additive, reversible migrations with backups.

### 2. Mobile site camera and evidence

- Add an explicit in-app camera capture flow (not only gallery selection) using Android Activity Result camera contracts.
- Support multiple site photos per work log / inspection, with project, phase, author, timestamp, and optional caption.
- Compress and resize images before upload; enforce MIME/signature validation and file-size limits server-side.
- Queue uploads offline with stable idempotency keys; show pending/uploaded/failed states and retry safely.
- Preserve original evidence and audit metadata; do not overwrite an existing photo silently.
- Add desktop gallery/timeline view with filters by project, date, author, and phase.

### 3. Reliable notifications

- Keep local WorkManager reminders as a fallback and improve scheduling/retry/permission states.
- Add server-originated push delivery using Firebase Cloud Messaging (FCM) for timely alerts while the app is backgrounded or closed, with device registration, token rotation, logout revocation, and per-user/device preferences.
- Push categories: urgent approvals, overdue tasks, project schedule changes, safety incidents, stock thresholds, invoice/payment reminders, and sync conflicts.
- Store notification events server-side; push is a delivery channel, not the source of truth. Deep links must open the relevant authorized record.
- Add delivery diagnostics and deduplication; never send confidential finance/HR content in lock-screen payloads.
- Physical power-off limitation: no app can receive a live notification while the phone is fully powered off. Queue the event server-side and deliver after the phone restarts and reconnects. Android battery optimization and OEM restrictions can also delay background delivery.

### 4. Field operations

- Daily site report with crew, attendance, hours, work completed, materials used, blockers, safety notes, and photo evidence.
- Inspection checklists for substrate, preparation, application, environment, and final acceptance.
- Project milestones, phase assignment, due-date alerts, and progress updates.
- Offline-first capture with conflict-safe synchronization; approvals and financial/stock mutations remain server-authoritative.

### 5. Premium UX and accessibility

- Windows: adaptive navigation, command palette, dense data tables with responsive card fallback, polished forms, keyboard navigation, skeleton/loading/error/empty states.
- Android: Compose-native surfaces, thumb-friendly controls, bottom navigation, camera-first field workflow, readable typography, and compact layouts for small screens.
- Shared visual specification: spacing, radii, elevation, typography scale, semantic colors, status colors, icon sizing, motion rules, and reduced-motion support.
- Both dark and light themes must be complete; do not force dark glass styling into light mode.
- Performance budget: avoid heavy animation, large image payloads, unnecessary background polling, and large dependencies.

## Security, data, and compatibility constraints

- Preserve current database contents, primary keys, user accounts, role assignments, and existing API contracts.
- All new routes must authenticate and enforce server-side RBAC; client-side visibility is not authorization.
- Validate input with Zod; validate uploaded file signatures and limits; sanitize names; audit sensitive changes.
- Never place signing keys, FCM service credentials, or server secrets in the client or repository. Use GitHub Actions secrets and server-side environment variables.
- Use additive migrations only, with backup/restore verification and rollback notes.
- Keep idempotency and offline outbox behavior for retryable writes.
- No forced data reset, destructive migration, force push, or direct main-branch writes.

## Required verification before release

1. Inspect and review every changed file and migration.
2. Unit tests for camera metadata, upload limits, notification deduplication, device token lifecycle, RBAC, and offline retry.
3. API integration tests using a temporary persisted SQLite database (not mocked screen state).
4. Android unit/build tests and Windows Tauri clean build.
5. Manual QA on real Android hardware: camera permission denied/granted, offline capture, upload retry, background/closed app notification, reboot/reconnect behavior, and notification permission denied/granted.
6. Windows QA at 1024px, 1366px, 1920px; Android QA on compact and large screens; dark and light themes.
7. Verify no regressions in existing ERP modules, authentication, backups, synchronization, and existing data.
8. Publish only after all required checks pass and all release assets are tied to the exact merged commit.

## Delivery sequence

- Phase A: design-system and current-feature audit; identify missing API/data contracts.
- Phase B: employee onboarding and crew assignment improvements.
- Phase C: camera capture, evidence timeline, offline upload queue.
- Phase D: server-side FCM registration and push delivery; local reminder fallback.
- Phase E: daily site reports, inspections, and project phase workflows.
- Phase F: responsive polish, accessibility, performance, regression testing, and release.

Each phase must be implemented in source code, tested, reviewed in a pull request, and merged separately or as a clearly scoped PR. This roadmap itself is documentation only; it is not evidence that any feature has shipped.
