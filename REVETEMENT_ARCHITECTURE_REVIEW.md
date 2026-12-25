# REVÊTEMENT ERP — Revue d’architecture (v1.4.1)

> **Statut :** AUDIT UNIQUEMENT — aucune refonte multi-sociétés implémentée dans cette phase.

---

## 1. Architecture actuelle vérifiée

```text
[ Windows Tauri v2 (lanceur léger) ] ──┐
[ Navigateur Web / PWA React 19    ] ──┼── HTTPS / Cookie HttpOnly + CSRF HMAC ou Bearer ──▶ [ Express (server.ts) ]
[ Android Jetpack Compose (native) ] ──┘      (File locale OfflineOutbox + Sync)                   │
                                                                                                   ▼
                                                                                     [ node:sqlite (WAL, FK ON) ]
                                                                                     [ data/uploads + backups/  ]
```

### Évaluation selon les 8 critères demandés

| Critère | Capacité actuelle | Verdict | Justification vérifiée |
| --- | --- | --- | --- |
| **Multi-utilisateurs** | Oui | **SOLIDE** | Sessions SHA-256 par appareil, RBAC serveur 6 rôles, audit trail, transactions `BEGIN IMMEDIATE` sur opérations critiques. |
| **Multi-sociétés (même base)** | Hybride | **NON PRÊT POUR PRODUCTION** | `companies` et `company_memberships` existent, mais `core.ts`, `contracts.ts`, `documents.ts`, `admin.ts`, et plusieurs endpoints de `operations.ts` n’appliquent pas `company_id`, et 12+ colonnes ont des contraintes `UNIQUE` globales. |
| **Isolation stricte des données** | Partielle | **INCOMPLÈTE** | Bonne isolation sur `accounting`, `tax`, `payroll`, `supplier_payments`, `stock_transfers`, `bank_reconciliations` ; fuites possibles sur projets, partenaires, contrats, documents, actifs, rapports, admin. |
| **Clients Windows & Android** | Bonne base | **PARITÉ PARTIELLE** | Tauri v2 léger adapté aux PC 4 Go RAM, mais domaine `zrok.io` codé en dur (F-05). Android couvre les opérations terrain/RH/paie/fournisseurs, mais pas Comptabilité SCF, G50, rapprochement ni switch société (F-07). |
| **Workflows hors ligne** | Solide en conception | **BIEN ENGAGÉ** | Séparation claire entre opérations autorisées hors ligne vs soumises au serveur (`src/domain/sync.ts`). File persistée, idempotence, backoff, conflits (`sync_conflicts`). Non validé sur matériel réel. |
| **Synchronisation fiable** | Bonne base | **À DURCIR** | Tests `offline-sync` et `offline-recovery` verts ; reste à auditer chaque entité de `sync.ts` pour l’isolation `company_id` et les suppressions/tombstones. |
| **Licences commerciales** | Absente | **À CONCEVOIR** | Aucun système de licence, quota, ni désactivation commerciale. |
| **Installations clientes indépendantes** | Très bonne base | **PRÊT APRÈS F-05** | SQLite local + backups autonomes + dossiers `REVETEMENT_DATA_DIR`, `REVETEMENT_UPLOAD_DIR`, `REVETEMENT_BACKUP_DIR` déjà paramétrables via `.env` ! Seul le domaine hardcodé du lanceur Tauri bloque la distribution multi-clients. |

---

## 2. Options architecturales pour la distribution multi-entreprises

### Option A — **Instance isolée par entreprise (Recommended à court/moyen terme)**
- Chaque société cliente dispose de sa propre instance Node/Express + sa propre base SQLite (`revetement.sqlite`), ses propres `uploads/` et `backups/`.
- **Avantages :** Isolation physique totale (zéro risque de fuite inter-clients), sauvegardes/restaurations par client triviales, coût mémoire minimal (4 Go RAM), compatible immédiatement avec l’existant après paramétrage propre de l’URL dans Tauri/Android.
- **Risques :** Mises à jour multi-clients à automatiser (script/Docker/release), pas de tableau de bord consolidé natif inter-sociétés.
- **Effort :** **Faible** (supprimer `zrok.io` hardcodé, documenter `.env` client, ajouter script d’onboarding + outil de mise à jour).

### Option B — **Multi-sociétés logique sur base SQLite partagée**
- Compléter la migration `company_id` entamée en v1.4.x sur **100 % des 57 tables et 11 routeurs**, remplacer les `UNIQUE` globaux par `UNIQUE(company_id, code)` via migrations additives/reconstructions contrôlées, et isoler `UPLOAD_DIR/<companyId>/` + `BACKUP_DIR/<companyId>/`.
- **Avantages :** Un groupe détenant plusieurs filiales peut changer de société depuis une seule session.
- **Risques :** **Élevé** — une seule requête SQL oubliant `WHERE company_id = ?` expose les données d’un autre client. SQLite n’offre pas de Row-Level Security (RLS) native.
- **Effort :** **Élevé** (audit exhaustif de ~150 routes + reconstruction safe des contraintes `UNIQUE` + tests d’intrusion inter-tenant sur chaque route).

### Option C — **SaaS centralisé sur PostgreSQL (Supabase / Cloud SQL) avec RLS**
- Activer la piste `supabase/migrations` existante, remplacer `node:sqlite` par PostgreSQL avec Row-Level Security (RLS) native par `company_id`.
- **Avantages :** Vraie isolation niveau moteur DB, scalabilité horizontale, licences/abonnements centralisés.
- **Risques :** Coût d’hébergement, perte du fonctionnement autonome hors ligne côté PC local sans réarchitecture importante, effort de migration lourd.
- **Effort :** **Très élevé**.

### Recommandation d’architecture
1. **Pour vendre immédiatement à des entreprises indépendantes :** adopter **l’Option A (une installation/base SQLite isolée par entreprise)**. C’est l’option la plus sûre, la moins chère et la plus robuste face aux coupures réseau.
2. **En parallèle sur la base de code actuelle (v1.4.x) :** terminer proprement l’isolation `company_id` de l’Option B (F-01 à F-04) uniquement pour les **filiales d’un même groupe** ou en vue de sécuriser les routes déjà exposées dans `/api/companies`. **Ne pas utiliser une seule base SQLite pour des concurrents externes sans RLS PostgreSQL (Option C).**

---

## 3. Contraintes de maintenance et performance (PC 4 Go RAM)

- **Point positif :** Aucun worker lourd, aucune dépendance IA appelée en runtime métier, rate limiter borné (`maxBuckets = 10_000`), mode SQLite `WAL` adapté aux accès simultanés raisonnables.
- **Points de vigilance :**
  - `server.ts` ligne 41 autorise `express.json({ limit: '15mb' })` pour absorber les uploads base64 — risque de pic mémoire si plusieurs clients uploadent simultanément un fichier de 10 Mo sur un serveur 4 Go RAM. Recommandation future : passer les uploads binaires en streaming `multipart` ou limiter la concurrence d’upload.
  - `operations.ts` (3 321 lignes) et `AdminModule.tsx` (2 299 lignes) gagnent à être découpés par domaine métier (sans changer les APIs ni le comportement).
  - La suite `npm test` exécute 25 fichiers et passe en ~13,8 s ; ajouter `desktop-cors.test.ts` et des tests de non-fuite multi-sociétés sur `core`, `contracts`, `documents`, `admin`.
