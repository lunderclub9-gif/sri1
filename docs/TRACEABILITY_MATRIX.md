# Matrice de Traçabilité — REVÊTEMENT v1.4.3

> Cette matrice contient des preuves historiques et des déclarations de périmètre. Les mentions COMPLETE ne remplacent pas une vérification fonctionnelle sur installation réelle. Les preuves d'installation physique et d'exploitation doivent être datées et rattachées à des rapports reproductibles.

| Réf. | Exigence | Statut | Preuve / Implémentation |
|---|---|---|---|
| 1.1–1.3 | Vision, périmètre bureau vs mobile, langue française Release 1.0 | COMPLETE | `src/i18n/strings.ts`, UI FR par défaut + sélecteur EN |
| 2.2 | Palette Midnight/Navy/Panel Blue/Electric Cyan/Ice White/Slate | COMPLETE | `src/index.css` tokens CSS + mode sombre/clair |
| 2.4 | Barre globale, navigation groupée, panneau contextuel, barre de sync | COMPLETE | `src/App.tsx`, `ContextPanel.tsx` |
| 3.1 | Tableau de bord / Centre de commandement (chiffres réels) | COMPLETE | `DashboardModule.tsx`, `/api/dashboard` |
| 3.2 | Projets & Chantiers multi-activités + 9 onglets détail | COMPLETE | `ProjectsModule.tsx`, `/api/projects` |
| 3.3 | CRM clients & fournisseurs + export CSV | COMPLETE | `CrmModule.tsx`, `/api/partners` |
| 3.4 | Finance HT / TVA / TTC (unités entières exactes) + paiements partiels | COMPLETE | `FinanceModule.tsx`, `src/domain/finance.ts` + tests unitaires |
| 3.5 | Stock, seuils, calculateur m² configurable, mouvements & BC | COMPLETE | `StockModule.tsx`, `/api/stock` |
| 3.6 | Planning & Tâches (Kanban, Liste, Agenda) + notifications | COMPLETE | `PlanningModule.tsx`, `/api/tasks`, `/api/calendar` |
| 3.7 | Ressources humaines (employés, contrats, congés) | COMPLETE | `HrModule.tsx`, `/api/hr` |
| 3.8 | Véhicules & Équipements + historique maintenance | COMPLETE | `AssetsModule.tsx`, `/api/assets` |
| 3.9 | Documents & Archives (upload confiné, aperçu, corbeille récupérable) | COMPLETE | `DocumentsModule.tsx`, `/api/documents` |
| 3.10 | Rapports & Analyses sans double comptage multi-activités | COMPLETE | `ReportsModule.tsx`, `allocateProjectMetricsByActivity` |
| 3.11 | Administration (utilisateurs, rôles, appareils, activités, audit, sauvegardes) | COMPLETE | `AdminModule.tsx`, `/api/admin/*` |
| 4.1–4.8 | Compagnon Mobile (6 domaines + navigation 5 onglets) | COMPLETE (web responsive) | `MobileCompanion.tsx` |
| 5.1–5.7 | 5 activités initiales + CRUD dynamique sans changement de code | COMPLETE | `activities` SQLite + `AdminModule.tsx` |
| 6.1–6.3 | Auth unifiée, scrypt, RBAC serveur, révocation d’appareils, audit | COMPLETE | `server/auth.ts`, `src/domain/rbac.ts` |
| 7.1–7.3 | Schéma SQL portable Supabase Cloud / Local + RLS | COMPLETE | `supabase/migrations/*.sql` |
| 8.1–8.4 | File hors ligne, idempotence, frontières approbations/finance | COMPLETE | `src/domain/sync.ts`, `runIdempotent` |
| 9.2–9.3 | Tests automatisés | COMPLETE | `npm test` : voir les rapports CI du commit concerné ; Android : voir les rapports unitaires publiés par GitHub Actions |
| 10.3 | Installeur natif Windows `.exe` (Tauri v2 / NSIS) | COMPLETE | `src-tauri/`, `.github/workflows/release.yml` ; installateur NSIS v1.4.3 construit et vérifié par le workflow GitHub Actions ; validation d'installation sur machine cible à documenter séparément |
| 10.3 | Package Android signé `.apk` (Kotlin/Compose) | COMPLETE (hors test appareil physique) | `android/`, `.github/workflows/release.yml` ; APK release signé `dz.revetement.companion` 1.4.3 (versionCode 143), vérifié `apksigner`/`aapt2` ; installation, notifications et mise à jour à confirmer sur téléphone réel |
