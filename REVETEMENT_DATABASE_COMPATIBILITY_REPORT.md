# REVÊTEMENT ERP v1.4.2 — Database Compatibility & Recovery Report

**Date:** 2026-12-25  
**Engine:** Node.js `v22.24.0` built-in `node:sqlite` (`DatabaseSync`, `backup`)  
**Schema Impact in v1.4.2:** **No breaking schema changes or destructive migrations.**

---

## 1. Compatibility & Integrity Verification

Verified via an isolated upgrade test (starting from a minimal pre-v1.4.x SQLite database without `company_id` columns, `company_memberships`, or license tables) and Scenario E backup/restore execution:

| Check | Result | Evidence |
|---|---|---|
| Additive schema upgrade (legacy DB → v1.4.2) | **PASS** | Existing `users` (`u-legacy`) and `company_settings` (`SARL ANCIENNE`) rows preserved intact |
| Automatic `company_memberships` backfill | **PASS** | Legacy user automatically assigned to `'default'` company (`server/db.ts:1422`) |
| Total tables after boot/upgrade | **59 tables** | All tables created idempotently with `CREATE TABLE IF NOT EXISTS` |
| SQLite `journal_mode` | **WAL** | Concurrent read safety during writes and backups |
| Foreign key enforcement (`PRAGMA foreign_keys`) | **Enabled (`1`)** | Zero violations (`PRAGMA foreign_key_check` = `0`) |
| `PRAGMA integrity_check` | **`ok`** | Passed both after upgrade and after restore |
| NOT NULL / schema constraints | **PASS** | Confirmed `partners.code` NOT NULL constraint enforced |

---

## 2. Backup & Restore Verification (Scenario E)

Executed in an isolated temporary directory (`revetement-dbqa-*`), never touching workspace/production data:

1. Seeded a customer row (`cli-e`, `Client Backup E`) and uploaded binary file (`doc-e_v1.pdf`).
2. Executed `createDatabaseBackup('qa_e')` → created SQLite online backup (`831,519 bytes`) + mirrored upload directory + SHA-256 manifest.
3. Executed `verifyBackupIntegrity()` → `valid: true`, `tableCount: 59`, `sha256: 221e9563c8950bd31fca45e807e602895ead93910ebc6369fad95c18ebaa6fc5`, `uploadedFilesChecked: 1`, `missingOrCorruptFiles: []`.
4. Simulated data loss by deleting the DB row and unlinking `doc-e_v1.pdf`.
5. Executed `restoreFromBackup()`:
   - Automatic pre-restore safety snapshot created (`revetement_pre_restore_2026-12-25T22-29-21-814Z.sqlite`).
   - Restored DB row (`Client Backup E`) and exact binary bytes of `doc-e_v1.pdf` (`restoredFiles: 1`).
   - Post-restore `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `0` violations.

---

## 3. Document Storage & Synchronization Compatibility

- **Atomic file writes:** `POST /api/documents` and `POST /api/documents/:id/replace` write asynchronously to a hidden `.tmp` file in `UPLOAD_DIR`, call `fsync`, then atomically `rename` to the final path. Existing upload filenames and `stored_path` values remain 100% backward compatible.
- **Sync Protocol v2:** Verified via `offline-sync.test.ts` and `offline-recovery.test.ts` (including idempotent `clientDocumentId` uploads and conflict resolution).
- **Important Multi-Company Note:** `accounting_accounts` and `accounting_periods` still use global `code` primary keys across the SQLite file. Backups capture all companies together and are now strictly restricted to the `OWNER` role.

---

## 4. Known Runtime Note

`node:sqlite` emits Node's standard `ExperimentalWarning: SQLite is an experimental feature and might change at any time` on Node 22. Pin the server runtime to a tested Node 22 LTS version on customer deployments and keep scheduled backups enabled.
