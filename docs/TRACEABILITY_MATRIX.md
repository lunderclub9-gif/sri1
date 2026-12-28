# Matrice de Traçabilité — REVÊTEMENT v1.4.3

 > Cette matrice décrit l’implémentation et les preuves attendues. Les statuts ne constituent pas une certification indépendante. Les builds CI ne remplacent pas les essais d’installation, de mise à jour, de sauvegarde/restauration et d’utilisation métier sur des appareils réels.

| Réf. | Exigence | Statut | Preuve / Implémentation |
|---|---|---|---|
| 1.1–1.3 | Vision, périmètre bureau vs mobile, langue française | IMPLEMENTED (à valider sur installation) | `src/i18n/strings.ts`, UI FR par défaut + sélecteur EN |
| 2.2 | Thèmes visuels et tokens d’interface | IMPLEMENTED (design actuel à confirmer visuellement) | `src/index.css` tokens CSS + mode sombre/clair ; ne pas utiliser cette ligne comme promesse d’une refonte graphique spécifique sans capture de la version livrée |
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
| 4.1–4.8 | Compagnon mobile natif et expérience responsive | IMPLEMENTED (périmètre distinct du bureau) | `android/` Kotlin/Jetpack Compose ; `src/components/companion/MobileCompanion.tsx` pour l’expérience web responsive |
| 5.1–5.7 | 5 activités initiales + CRUD dynamique sans changement de code | COMPLETE | `activities` SQLite + `AdminModule.tsx` |
| 6.1–6.3 | Auth unifiée, scrypt, RBAC serveur, révocation d’appareils, audit | COMPLETE | `server/auth.ts`, `src/domain/rbac.ts` |
| 7.1–7.3 | Schéma SQL portable Supabase Cloud / Local + RLS | COMPLETE | `supabase/migrations/*.sql` |
| 8.1–8.4 | File hors ligne, idempotence, frontières approbations/finance | COMPLETE | `src/domain/sync.ts`, `runIdempotent` |
| 9.2–9.3 | Tests automatisés | COMPLETE | `npm test` : voir les rapports CI du commit concerné ; Android : voir les rapports unitaires publiés par GitHub Actions |
| 10.3 | Installeur natif Windows `.exe` (Tauri v2 / NSIS) | CONFIGURÉ — artefact v1.4.3 à confirmer | `src-tauri/`, `.github/workflows/release.yml` ; la CI de PR vérifie la construction. Ne déclarer l’installateur officiel disponible qu’après contrôle de l’artefact de release et de son SHA-256 ; installation sur machine cible à documenter séparément |
| 10.3 | Package Android signé `.apk` (Kotlin/Compose) | CONFIGURÉ — artefact v1.4.3 à confirmer | `android/`, `.github/workflows/release.yml` ; manifeste configuré en 1.4.3 (versionCode 143). La signature et l’artefact final doivent être confirmés dans le workflow de release et testés sur appareil réel avant distribution |
