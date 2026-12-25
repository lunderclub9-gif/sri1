# REVÊTEMENT ERP — Rapport de Revue UI/UX (NOIR IMPÉRIAL)

**Version :** `v1.4.1`  
**Outil de vérification :** Playwright CLI (`0.1.22`) sur serveur compilé isolé (`1440×900` desktop + `390×844` mobile)  
**Direction visuelle :** **NOIR IMPÉRIAL** (charbon profond `#08070B`, surfaces verre fumé, bordeaux `#A51E50`/`#941B4B`, accents magenta `#C43B7D` — **aucun thème Bleu-et-Blanc**, interface **100 % en français**, **zéro fonctionnalité IA**)

---

## 1. Écrans vérifiés dans un vrai navigateur

1. **Écran de connexion (`http://localhost:3000`)**
   - Desktop `1440×900` et mobile `390×844`.
   - Rendu : hiérarchie sobre, contraste élevé, fond industriel subtil, champs lisibles, bouton principal bordeaux/magenta, zéro erreur console JS.
2. **Tableau de bord (instance isolée `127.0.0.1:3011`, `1440×900`)**
   - Rendu : barre latérale organisée, cartes KPI `tabular-nums`, états vides propres (`0 chantiers actifs`, `0,00 DA`), zéro pill décorative superflue, zéro bordure latérale épaisse.
3. **Administration → Configuration (`CompanyLicensePanel`, desktop `1440×900` & mobile `390×844`)**
   - Checklist **Préparation de l’entreprise** (barre de progression + liens directs vers Utilisateurs et Sauvegardes).
   - Bloc **Identité, fiscalité & personnalisation** (import logo PNG/JPEG/WebP, forme juridique, régime fiscal, devise, NIF/RC/NIS/AI, préfixes factures/devis, TVA, pied de page, modules activés, sauvegardes automatiques).
   - Bloc **Licence commerciale & postes autorisés** (statut Ed25519, formule, expiration, période de grâce, quota de postes, activation par jeton signé, tableau des appareils avec remplacement tracé).
   - Débordement horizontal desktop : **`0 px`**.
   - Layout mobile `390×844` : empilement propre sans coupure ni superposition.

---

## 2. Anomalies détectées et corrigées pendant la vérification

| Priorité | Anomalie constatée | Correctif appliqué | Preuve post-correctif |
|---|---|---|---|
| **Haute** | Compteur `0/0 utilisateur(s) actif(s)` affiché juste après `/api/auth/setup` alors que le Propriétaire est connecté | Insertion atomique de `(ownerId, 'default', 'OWNER')` dans `company_memberships` dans `server/routes/auth.ts` + sync optionnel de `companyName` | Re-test Playwright Round 2 : **`1/1 utilisateur(s) actif(s)`** vérifié |
| **Haute** | Divergence de contrat DTO dans `CompanyLicensePanel.tsx` (`rc`/`ai`/modules vs `rcNumber`/`aiNumber`/`ALL_MODULE_KEYS`) | Alignement strict sur le schéma `/api/companies/current` (`server/routes/companies.ts`) | Sauvegarde + reload vérifiés : préfixe facture **`ALF`** persisté |
| **Moyenne** | URL de tunnel développeur (`zrok.io`) hardcodée dans les lanceurs Windows/Android | Suppression des URL et en-têtes développeur ; écran de configuration initiale propre sur Windows Tauri et défaut vide sur Android | Grep propre sur le code source applicatif |

---

## 3. Observations console & limites

- **Console en sandbox hors-ligne :** Une seule erreur réseau attendue concerne le chargement distant de `fonts.googleapis.com` dans l’environnement sandbox bloqué (le fallback système s’affiche proprement). En production avec accès Internet, les polices `Plus Jakarta Sans` / `Manrope` / `JetBrains Mono` chargent normalement.
- **Vérifications non réalisables dans cet environnement :**
  - Le lancement `file://` du HTML Tauri (`src-tauri/launcher/index.html`) est bloqué par la politique de sécurité de Playwright CLI.
  - Les écrans natifs Android Jetpack Compose et la fenêtre Windows NSIS compilée nécessitent leurs toolchains respectives (`gradle`/`java`, `cargo`/`rustc`).
- **Tests d’intégration & build :** `npm run lint` (`tsc --noEmit`) : **0 erreur** ; `compile_applet` : **build réussi** ; `npm test` : **136/136 tests réussis**.

---

## 4. État Pull Request / Git

Cet environnement cloud ne possède **pas de dossier `.git` ni de CLI `gh`**. Aucune branche distante, commit ni Pull Request GitHub n’a donc pu être créée directement depuis cet espace de travail ; l’ensemble des modifications et des 6 rapports sont prêts pour revue et intégration manuelle dans `lunderclub9-gif/revatemnt`.
