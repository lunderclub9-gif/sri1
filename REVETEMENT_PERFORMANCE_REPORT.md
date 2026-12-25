# REVÊTEMENT ERP v1.4.2 — Performance Report

**Date:** 2026-12-25  
**Target Binary:** Freshly built production server `dist/server.mjs` (`NODE_ENV=production`)  
**Environment:** Linux container sandbox, Node.js `v22.24.0`, local SQLite (`node:sqlite`, WAL mode), isolated temporary `REVETEMENT_DATA_DIR`.

---

## 1. Measured Results

| Metric | Measured Value | Notes |
|---|---|---|
| Cold startup to `GET /api/health` (`200 OK`) | **1,450.8 ms** | Includes SQLite init, schema checks, and reminder scheduler boot |
| Idle memory (`VmRSS`) | **206.1 MB** | Well within low-RAM (4 GB) Windows 11 target budget |
| Post-load memory (`VmRSS`) | **252.7 MB** | After 100 API inserts + 5 MB PDF base64 atomic upload/download |
| Initial Owner setup (`POST /api/auth/setup`) | **142.0 ms** | Includes `scrypt` password hashing + transaction |
| Bulk API writes (100 partners created sequentially) | **499.2 ms** | ~4.99 ms per authenticated write + audit log |
| Dashboard API (`GET /api/dashboard`, avg of 5 calls) | **7.8 ms** | Fast SQLite aggregation |
| Partner listing (`GET /api/partners`, 100 rows) | **7.8 ms** | Single indexed query |
| Large document upload (5 MB PDF, base64 JSON) | **240.8 ms** | Includes decode, magic-byte check, temp write, `fsync`, atomic rename, SQLite insert |
| Large document download (5 MB PDF) | **65.0 ms** | Exact byte-length verified (`0` leftover `.tmp` files) |
| Sync pull (`GET /api/sync/pull`) | **5.6 ms** | HTTP `200`, low payload latency |
| Full automated test suite (`npm test`, 138 tests / 22 suites) | **13.29 s** | All isolated SQLite instances cleaned up |

---

## 2. Assessment & Bottleneck Notes

- **Startup & Footprint:** Idle RSS of ~206 MB and peak ~253 MB during a 5 MB base64 upload confirms safe operation on entry-level 4 GB RAM Windows 11 servers.
- **Large Documents:** Uploading a 5 MB PDF via base64 JSON takes ~6.7 MB on the wire and allocates both the decoded `Buffer` and JSON string in memory temporarily (bounded by the 10 MB file cap and 15 MB JSON body limit). Acceptable for occasional site photos/PDFs; consider multipart streaming if future versions raise file limits above 10 MB.
- **Unmeasured in This Sandbox:**
  - Actual Windows 11 WebView2 client startup / CPU under real desktop usage.
  - Android Compose cold start / low-RAM device scrolling & background `WorkManager` battery profile.
  - Multi-year production DB scale (e.g., 50,000+ invoices/journal lines) and concurrent LAN/WAN clients over ADSL.
