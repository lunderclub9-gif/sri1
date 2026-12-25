# REVÊTEMENT ERP — Android Companion Feature Matrix (v1.3.0)

> Verification note: This sandbox has no JDK, Gradle, or Android SDK installed. Kotlin/Compose code is validated statically against API contracts and existing conventions; APK compilation and on-device acceptance tests remain `IMPLEMENTED_NOT_VERIFIED` until executed via Android Studio or GitHub Actions (`./gradlew assembleDebug`).

| Mobile Capability | Status | Native Kotlin Files | Backend APIs | Notes |
| --- | --- | --- | --- | --- |
| Auth, Login, Setup, Session Persistence & Logout | `IMPLEMENTED_NOT_VERIFIED` | `SessionStore.kt`, `ApiClient.kt`, `AppScreens.kt` | `/api/auth/*` | Bearer token + 401 expiry handling |
| Dashboard & KPIs + Quick Navigation | `IMPLEMENTED_NOT_VERIFIED` | `AppScreens.kt` | `/api/dashboard` | Futuristic Glass dark theme |
| Customers & Suppliers (CRM) — Create / Edit / Delete / Search | `IMPLEMENTED_NOT_VERIFIED` | `ModulesOperationsScreens.kt`, `ErpApi.kt` | `/api/partners/*` | Full CRUD native |
| Contracts — List / Create / Renew / Delete | `IMPLEMENTED_NOT_VERIFIED` | `ModulesOperationsScreens.kt`, `ErpApi.kt` | `/api/contracts/*` | Countdown badges & renewal action |
| Projects — List / Status / Phases / Work Logs / Photos | `IMPLEMENTED_NOT_VERIFIED` | `AppScreens.kt`, `PhotoUploadQueue.kt` | `/api/projects/*`, `/api/documents` | Offline photo queue supported |
| Tasks, Calendar & Field Notes (Offline Sync) | `IMPLEMENTED_NOT_VERIFIED` | `AppScreens.kt`, `NotesAndWebScreens.kt`, `OfflineOutbox.kt` | `/api/sync/*`, `/api/tasks/*` | Idempotent offline replay |
| Approvals — List / Approve / Reject / More Info | `IMPLEMENTED_NOT_VERIFIED` | `ModulesOperationsScreens.kt`, `ErpApi.kt` | `/api/approvals/*` | Strictly online (server-authoritative) |
| Finance — Invoices, Quotes, Expenses, Accounts | `IMPLEMENTED_NOT_VERIFIED` | `ModulesResourcesScreens.kt`, `ErpApi.kt` | `/api/finance/*` | Native **Encaisser**, **Devis / Facture**, and controlled **Annuler** modals wired |
| Finance — Supplier Balances & Payments | `IMPLEMENTED_NOT_VERIFIED` | `ModulesResourcesScreens.kt`, `ErpApi.kt`, `ErpModels.kt` | `/api/finance/supplier-balances`, `/api/finance/supplier-payments` | Native **Fournisseurs** tab with balances and **Régler** settlement modal |
| Stock — Products, Movements, PO Receipt, Delete | `IMPLEMENTED_NOT_VERIFIED` | `ModulesResourcesScreens.kt`, `ErpApi.kt` | `/api/stock/*` | Now triggers atomic PO→Expense→Project cost sync server-side |
| HR — Employees, Leaves, Attendance & Payroll | `IMPLEMENTED_NOT_VERIFIED` | `ModulesResourcesScreens.kt`, `ErpApi.kt`, `ErpModels.kt` | `/api/hr/*` | Native **Pointage** modal, **Paie** tab, and **Verser** salary payment modal (`REQUIRES_PROFESSIONAL_VALIDATION`) |
| Assets & Maintenance Logs CRUD | `IMPLEMENTED_NOT_VERIFIED` | `ModulesResourcesScreens.kt`, `ErpApi.kt` | `/api/assets/*` | Expiry badges & maintenance history |
| Documents — Browse / Trash / Delete / Upload Photos | `IMPLEMENTED_NOT_VERIFIED` | `ModulesSystemScreens.kt`, `PhotoUploadQueue.kt` | `/api/documents/*` | Share/print hooks rely on Android Intents |
| Reports & Analytics | `IMPLEMENTED_NOT_VERIFIED` | `ModulesSystemScreens.kt`, `ErpApi.kt` | `/api/reports/analytics` | Native summary cards |
| Admin — Company, Users, Activities, Sessions, Backups, Health | `IMPLEMENTED_NOT_VERIFIED` | `ModulesSystemScreens.kt`, `ErpApi.kt` | `/api/admin/*` | Full native administration |
| Notifications & WorkManager Background Reminders | `IMPLEMENTED_NOT_VERIFIED` | `notify/BootReceiver.kt`, `NotificationScheduler.kt`, `ReminderWorker.kt` | `/api/notifications/*` | Re-scheduled on boot |
| Barcode / QR Scanner | `MISSING` | — | — | Requires CameraX/ML Kit dependency & physical device verification |
| Native On-Device PDF Generation (Payslip/Invoice/Quote) | `PARTIAL` | `AppScreens.kt` (Web/DownloadManager) | Server print/export views | Full offline native `PdfDocument` builder queued for next mobile batch |
| APK Release Compilation & Device Acceptance Suite | `BLOCKED` | — | — | JDK/Gradle/Android SDK not installed in this container |
