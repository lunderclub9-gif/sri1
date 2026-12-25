# REVÊTEMENT — Architecture Technique & Migration Supabase

## 1. Déploiement actuel (plateforme web full-stack légère)
Cette instance exécute un backend Express compilé en bundle ESM (`dist/server.mjs`) + base SQLite transactionnelle (`node:sqlite`, mode WAL, clés étrangères activées) couplé à une interface React 19 / Vite / Tailwind CSS v4.

- **ERP Bureau** : les 14 domaines/modules complets (Tableau de bord, Projets & Chantiers, Planning & Tâches, CRM, Finance HT/TVA/TTC, Stock & Achats, Contrats & Avenants, RH, Véhicules & Équipements, Documents & Archives, Notifications & Rappels, Rapports & Analyses, Recherche globale, Administration).
- **Compagnon Mobile** : 6 domaines ciblés (Notifications, Agenda, Tâches, Approbations, Synthèse entreprise selon le rôle, Notes) avec file d’attente hors ligne et clés d’idempotence (`Idempotency-Key`).
- **Applications clientes prêtes au build** : projet desktop **Tauri v2** (`src-tauri/`) et compagnon natif **Android Kotlin / Jetpack Compose** (`android/`), connectés à la même API Express.

## 2. Portabilité vers Supabase Cloud & Supabase Local (auto-hébergé)
Toute la configuration d’infrastructure est centralisée côté serveur dans des variables d’environnement (`.env.example`) et n’est jamais exposée aux clients :

1. Exécuter les migrations PostgreSQL dans l’ordre :
   - `supabase/migrations/001_revetement_schema.sql`
   - `supabase/migrations/002_rls_policies.sql`
   - `supabase/migrations/003_storage_and_functions.sql`
   - `supabase/migrations/004_complete_erp_schema.sql`
   - `supabase/migrations/005_complete_rls_and_storage.sql`
2. Renseigner `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` et `SUPABASE_STORAGE_BUCKET` exclusivement côté serveur (jamais dans le frontend, Windows ou Android).
3. Vérifier la migration en mode simulation : `npm run migrate:supabase -- --dry-run`.
4. Une fois les comptes créés dans Supabase Auth, lancer la migration réelle (sauvegarde automatique préalable incluse) : `npm run migrate:supabase`.
5. Pour **Supabase Local**, seule la valeur `SUPABASE_URL` et les clés locales changent — le contrat API et le schéma restent identiques.

## 3. Règles d’intégrité et de sécurité
- **Montants financiers** : unités entières exactes (`centimes`, `BIGINT` en PostgreSQL / `INTEGER` en SQLite), arrondi half-up.
- **Authentification** : mots de passe hachés via `scrypt` avec sel aléatoire et comparaison à temps constant ; jetons de session stockés en empreinte `SHA-256` ; révocation immédiate par appareil et lors d’un changement de mot de passe.
- **Protection serveur** : limitation de débit en mémoire (`/api` global + routes `/auth` strictes), liste blanche CORS (`REVETEMENT_ALLOWED_ORIGINS`), en-têtes de sécurité (`nosniff`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` en HTTPS).
- **Documents & suppressions sûres** : vérification réelle du contenu des fichiers par signature binaire (magic bytes), nettoyage des noms de fichiers téléchargés, contrôle `RESTRICTED_HR`, corbeille obligatoire avant suppression définitive des documents et archivage préalable pour les notifications.
- **RBAC côté serveur** : chaque route vérifie le rôle et les permissions métier (`src/domain/rbac.ts`).
- **Hors ligne / Synchronisation** : les tâches, notes et événements acceptent la mise en file locale (`Idempotency-Key`). Les approbations, paiements et mouvements de stock exigent une confirmation serveur.
