# REVÊTEMENT ERP — Feuille de route de développement (depuis v1.4.1)

> **Principe directeur :** Ne **rien réimplémenter** de ce qui existe déjà et fonctionne en v1.4.1. Distinguer strictement **existant à sécuriser** vs **véritables manques** pour les Prompts 2 et 3.  
> **Protection des données :** Toutes les futures évolutions SQLite doivent être **additives, testées sur copie de base existante et réversibles** (sauvegarde `pre_migration` obligatoire).

---

## Déjà présent en v1.4.1 (ne pas dupliquer)
- Comptabilité SCF en partie double, périodes, clôture, extourne, balance, grand livre, états financiers (`accounting.ts`, `AccountingTab.tsx`).
- Fiscalité DZ / G50 configurable avec règles versionnées (`tax.ts`, `TaxG50Tab.tsx`).
- Rapprochement bancaire (`bank_reconciliations`, `ReconciliationTab.tsx`).
- Dettes fournisseurs & règlements partiels liés aux BC/dépenses (`SupplierPayablesTab.tsx`).
- Multi-entrepôts & transferts de stock (`stock_warehouse_balances`, `stock_transfers`).
- Présences, heures supplémentaires, cycles et paiements de paie configurables (`payroll.ts`, `PayrollTab.tsx`).
- Administration verticale repliable (9 sections), édition utilisateur (`PATCH /api/admin/users/:id`), modals de confirmation, mobile 390 px propre.
- Upload sécurisé par *magic numbers*, versioning documents, corbeille/restauration, sauvegardes SQLite en ligne avec manifeste SHA-256 miroir `uploads/` et `pre_restore`.
- File hors ligne, idempotence, backoff, gestion de conflits (`sync.ts`, `OfflineOutbox.kt`, `PhotoUploadQueue.kt`).
- Notifications déterministes multi-intervalles et `ReminderWorker.kt`.

---

## Phase A — Sécurisation prioritaire avant tout déploiement multi-entreprises
*À valider en premier (bloqueurs commerciaux).*

1. **Choix du modèle commercial** : confirmer **Option A (1 instance/base SQLite par client)** comme standard immédiat vs Option B (multi-sociétés interne).
2. **Correction isolation `company_id` (F-01, F-02, F-03, F-04)** :
   - Scoper par `company_id` : `core.ts`, `contracts.ts`, `documents.ts`, `admin.ts` et les endpoints restants de `operations.ts` (`convert`, `assets`, `approvals`, `notifications`, `DELETE` employés/congés, comptages de numérotation).
   - Auditer et couvrir 100 % de `sync.ts` avec des tests d’isolation croisée (Société A ne lit/modifie/supprime jamais Société B).
3. **Configuration client propre (F-05, F-06)** :
   - Supprimer la dépendance figée à `revetement-dz.shares.zrok.io` dans le lanceur Windows / CSP.
   - Ajouter la génération guidée de `REVETEMENT_SESSION_SECRET` dans les scripts d’installation.
4. **Hygiène CI/tests (F-08)** :
   - Ajouter `server/tests/desktop-cors.test.ts` à `npm test`.

---

## Phase B — Prompt 2 : Cœur métier & finance (uniquement les vrais manques)

1. **Trésorerie & caisse :**
   - Ajouter les **virements inter-comptes** atomiques (débit compte source / crédit compte destination + écriture comptable miroir, zéro doublon).
   - Ajouter des **reçus de caisse et bons de paiement imprimables**.
   - Ajouter les **soldes d’ouverture** traçables sur les comptes.
2. **Créances clients & dettes fournisseurs :**
   - Ajouter les **relevés de compte client et fournisseur imprimables** (solde initial, mouvements, paiements partiels, solde restant, échéances échues).
   - Compléter les échéanciers de paiement fournisseurs.
3. **Rentabilité projet intégrée :**
   - Relier explicitement **main-d’œuvre (heures/paie affectées), matériel (parc) et transport** sans double comptage avec les dépenses déjà enregistrées.
   - Compléter la fiche projet avec **photos avant/après liées, procès-verbal de livraison/réception imprimable**.
4. **Flux commercial complet :**
   - Ajouter **avenants / travaux supplémentaires** et **échéanciers de paiement / facturation partielle** sur contrats et devis convertis.
   - Vue **CRM 360°** consolidant projets, devis, contrats, factures, paiements, documents, historique des contacts et notes internes par partenaire.
5. **Tableau de bord :**
   - Vérifier que les indicateurs d’échéances à venir, retards projets et marges par chantier reflètent strictement les filtres de société et de période.

---

## Phase C — Prompt 3 : Opérations avancées & fiabilité

1. **Inventaire & Achats :**
   - Ajouter les vrais modules manquants : **demandes d’achat (DA)**, **devis fournisseurs comparatifs**, **campagnes d’inventaire physique** (écarts + validation) et **retours fournisseurs** (impact stock + finance atomique, sans doublon).
   - Historique des prix d’achat par fournisseur.
2. **Ressources humaines :**
   - Compléter les **contrats de travail structurés**, l’affectation analytique employé → chantier et les **rapports collaborateurs imprimables/exportables** (sans inventer de règles légales).
3. **Documents & Performance (4 Go RAM) :**
   - Passer progressivement les uploads binaires de base64 JSON (`15mb`) à un flux **multipart streamé** pour limiter la pression mémoire.
   - Vérifier la récupération des fichiers orphelins/altérés lors du contrôle d’intégrité.
4. **Parité Android & validation hors ligne réelle :**
   - Ajouter en lecture (puis actions ciblées selon besoin) sur Android : synthèse comptable/fiscale/rapprochement et sélecteur de société (si Option B utilisée).
   - Exécuter le plan de test terrain : coupure serveur, bascule Wi-Fi/4G, redémarrage, éditions concurrentes, résolution de conflits.
5. **Modularisation maîtrisée :**
   - Découper `server/routes/operations.ts` (finance, stock, HR, assets, notifications) et `AdminModule.tsx` sans casser les contrats API existants.

---

## Phase D — Validation externe & commercialisation (hors conteneur)
- Vérification GitHub (`branches`, `PR`, `CI`), compilation réelle **Android APK signé** (Gradle) et **Windows NSIS** (Tauri/Rust).
- Validation comptable/fiscale algérienne par un professionnel agréé.
- Conception de la couche **licence commerciale / installation client automatisée** une fois le modèle d’hébergement (Option A vs Option C) validé.
