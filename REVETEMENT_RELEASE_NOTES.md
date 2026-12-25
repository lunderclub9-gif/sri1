# REVÊTEMENT ERP v1.4.2 — Release Notes (QA Candidate)

**Status:** **Release Candidate — Pending CI Binaries & Physical-Device Sign-Off**  
**Version:** `1.4.2` (Android `versionCode = 142`)

---

## Highlights & Verified Changes

### Multi-Company Security Hardening (Fixed in QA Pass)
- Fixed login session assignment so every user logs strictly into their assigned company rather than defaulting to `default`.
- Re-verified company membership on every authenticated request for non-`OWNER` users.
- Scoped user management (`PATCH`, toggle, password reset, delete) and `ADMIN` session list/revoke routes strictly to the active company.
- Restricted global database backup creation, verification, download, restore, and deletion strictly to the `OWNER` role.

### Document Upload Reliability
- Replaced synchronous direct writes with asynchronous temp-file writes, `fsync`, and atomic rename for both document uploads and version replacements.
- Added automatic cleanup of temporary and orphaned files if disk write or database persistence fails.
- Isolated post-upload reminder checks (`runMonitoringChecks`) so a reminder error cannot turn a saved upload into a failed request.

### Notification & UI Improvements (v1.4.2)
- Filtered or permission-denied notifications on Windows and Android are no longer prematurely marked as delivered.
- Android schedules catch-up checks on app open and device reboot; urgent/high-priority alerts remain ongoing until acknowledged or snoozed.
- Strengthened dark-theme dropdown styling (`color-scheme: dark` and Chromium/WebView2 `appearance: base-select` support).
- Exposed authoritative server version (`"version": "1.4.2"`) in `GET /api/health`.

### Compatibility
- **No breaking SQLite schema changes** and no destructive migrations; existing v1.x data and uploaded files remain compatible.

---

## Release Artifacts & Checksums

| Artifact | Status | SHA-256 |
|---|---|---|
| `release-artifacts/revetement-erp-server-v1.4.2.tar.gz` (`4.6 MB`) | Built & verified clean in this environment | `0da690dd8ebc064088601004d97d766629d3f5fb4dcdb5ba9cc0b49654fcf6a3` |
| `Revetement-Setup-1.4.2.exe` (Windows NSIS installer) | **Pending GitHub Actions build (`windows-latest`)** | *Not yet built* |
| `Revetement-Android-1.4.2.apk` (Signed release APK) | **Pending GitHub Actions build & signing** | *Not yet built* |
| GitHub Release URL (`v1.4.2`) | **Pending push/CI release publication** | *Not yet published* |

Verify the server tarball with:
```bash
cd release-artifacts && sha256sum -c SHA256SUMS.txt
```

---

## Required Pre-Publication Checks
1. Push approved changes to GitHub and trigger `.github/workflows/release.yml` to build and verify the Windows NSIS installer and signed Android APK.
2. Confirm on physical Windows 11 (WebView2) and Android devices: dark dropdown contrast, notification permission/catch-up behavior, and urgent alert dismissal.
3. Back up the customer's existing data directory before applying the server update (`docs/releases/SERVER_UPDATE_v1.4.2_FR.md`).
4. Ensure `REVETEMENT_SESSION_SECRET` (≥ 32 random characters) is configured in production `.env`.
