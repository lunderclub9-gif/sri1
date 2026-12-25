# REVÊTEMENT ERP v1.4.2 — Security Review Report

**Date:** 2026-12-25  
**Scope:** Backend Express API (`server/`), Auth/RBAC/Sessions, Multi-Company Isolation, Document Upload/Download, Backups, Licensing, Frontend (`src/`), Tauri/Android Manifests, CI Release Workflow, and Dependency Audit.

---

## 1. Summary of Vulnerabilities Found & Remediated

| ID | Severity | Area | Finding | Fix Applied | Verification |
|---|---|---|---|---|---|
| SEC-01 | **Critical** | Multi-Company Auth (`server/routes/auth.ts`, `server/auth.ts`) | `POST /api/auth/login` omitted `companyId` when creating sessions, binding every non-default company user to `company_id = 'default'` on login. `attachAuth` also did not re-check membership for non-`OWNER` sessions. | Login now resolves the active company from `company_memberships` joined with active `companies` (rejecting non-`OWNER` users with no active company via HTTP 403). `attachAuth` re-verifies membership on every request. | Verified in `server/tests/documents-atomic.test.ts` (Company B admin login returns `companyBId`, gets 404 on Company A document). |
| SEC-02 | **High** | Cross-Company User & Session Admin (`server/routes/admin.ts`, `server/routes/auth.ts`) | User edit/toggle/reset-password/delete endpoints queried `users` globally without checking `company_memberships`. Session list/revoke endpoints allowed a Company B `ADMIN` to view/revoke other companies' and `OWNER` sessions. | Scoped all four user-mutation routes to members of `activeCompanyId` (returning 404 cross-company), checked other memberships before deleting a user row, passed `companyId` to `logAudit`, and scoped `ADMIN` session list/revoke strictly to active company non-`OWNER` sessions. | Verified in `server/tests/documents-atomic.test.ts` (404 on cross-company user mutations, Owner session hidden, 403 on cross-company revoke). |
| SEC-03 | **High** | Global Backup Access (`server/routes/admin.ts`) | Backup endpoints expose the full shared SQLite database (all companies) but allowed any company `ADMIN`. | Restricted `backups` list in `GET /api/admin/overview` and all five `/api/admin/backups*` routes strictly to `OWNER` role (HTTP 403 for non-`OWNER`). | Verified in `server/tests/documents-atomic.test.ts`. |
| SEC-04 | **Medium** | Document Upload Reliability (`server/routes/documents.ts`) | Synchronous `fs.writeFileSync` directly to `targetPath` could leave corrupt/partial files on interruption; unguarded `runMonitoringChecks()` could turn a persisted upload into HTTP 500; replace `UPDATE` lacked explicit `AND company_id = ?`. | Switched upload & replace to async temp-file write + `fsync` + atomic `rename`, added `.tmp` and DB-error orphan file cleanup, isolated `runMonitoringChecks()` in `try/catch`, and added `AND company_id = ?` on replace `UPDATE`. | Verified in `documents-atomic.test.ts` + 5 MB upload test (`0` `.tmp` leftovers). |

---

## 2. Security Controls Audited (PASS)

- **Passwords & Hashing:** `scrypt` with random 16-byte salt per user (`server/auth.ts`) and constant-time comparison (`crypto.timingSafeEqual`). Login equalizes timing for nonexistent/inactive accounts.
- **Sessions & Cookies:** Random 256-bit tokens stored as SHA-256 hashes only in SQLite; `HttpOnly`, `SameSite=Lax` (or `Secure; SameSite=None; Partitioned` in preview), revocable server-side; password reset/change revokes other active sessions.
- **CSRF & CORS:** Dual-layer CSRF check (`Origin`/`Referer` + `Sec-Fetch-Site` + per-session HMAC-SHA256 `X-CSRF-Token`) on cookie-authenticated mutations. Explicit origin allowlist (no wildcard `*` with credentials). `trust proxy` defaults to `false` and rejects `true`/`*`/`all`.
- **SQL Injection:** All routes use parameterized prepared statements (`?`). The few dynamic SQL snippets (`operations.ts:1184`, `accounting.ts:278`, `sync.ts:839`, `core.ts:190`) derive table names/clauses strictly from hardcoded allowlists.
- **XSS & CSP:** Zero `dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `eval`, or `new Function` hits across `src/` and `server/`. Production CSP restricts `script-src 'self'` and `object-src 'none'`. `X-Content-Type-Options: nosniff` enabled globally and on downloads.
- **File Uploads & Path Traversal:** Extension allowlist + magic-byte validation (`validateUploadedFileContent`) blocks PE/ELF/shebang executables and HTML/SVG payloads. Stored paths verified via `path.resolve` + trailing `path.sep` check against `UPLOAD_DIR` / `BACKUP_DIR`. `Content-Disposition` sanitized via `sanitizeFileName`.
- **Rate Limiting & Headers:** In-memory bounded rate limiter (`createRateLimiter`) applied globally to `/api` (300/min) and strictly to `/api/auth/setup` & `/login` (25/15m) and `/recover` (10/15m). `x-powered-by` disabled; no stack traces leaked.
- **Secrets Scan:** Zero hardcoded API keys, private keys, or live tokens in source code or `release-artifacts/`.
- **Commercial Licensing:** Ed25519 signature verification (`server/license.ts`) fails safely with offline resilience and strict `company_id` binding.
- **Android Manifest & CI Signing:** `android:allowBackup="false"`, `FileProvider` `exported="false"`, only `MainActivity` and `BootReceiver` exported. CI release workflow validates signing secrets, enforces pinned release certificate SHA-256 (`3b429a0a...36d9c`), runs `apksigner verify`, rejects debuggable APKs, and deletes the decoded keystore (`if: always()`).
- **Dependency Audit:** `npm audit --omit=dev` reported **0 vulnerabilities** across 281 production dependencies (624 total packages).

---

## 3. Residual Risks & Recommendations

1. **Shared Accounting Schema:** `accounting_accounts` and `accounting_periods` currently use global primary keys (`code`), not composite `(company_id, code)` keys. For commercial customers requiring strict regulatory separation, deploy one isolated server/database instance per company until those tables are refactored.
2. **Unused Dependency & Legacy Header:** `@google/genai` remains listed in `package.json` without active imports in `src/` or `server/` (recommend removing in next minor release to reduce install footprint). `skip_zrok_interstitial` remains in CORS `Access-Control-Allow-Headers` (`server/security.ts:276`) for legacy compatibility (tested by `desktop-cors.test.ts`); no `zrok` URLs remain hardcoded.
3. **Production Secret Hygiene:** Ensure `REVETEMENT_SESSION_SECRET` (≥ 32 random chars) is set in every production server `.env` so CSRF tokens stay stable across restarts.
4. **Windows & Android Runtime Checks:** No local `cargo`/`java` toolchain exists in this sandbox; verify signed binary integrity strictly from GitHub Actions output and test on physical devices.
