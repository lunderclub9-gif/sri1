# REVÊTEMENT ERP — Architecture de Licence Commerciale (Ed25519)

**Version :** `v1.4.1`  
**Modules :** `server/license.ts`, `server/routes/license.ts`, `src/components/modules/CompanyLicensePanel.tsx`, `server/tests/license.test.ts`

---

## 1. Principes de sécurité

1. **Cryptographie asymétrique Ed25519 native (`node:crypto`)** :
   - L’éditeur conserve la **clé privée Ed25519** strictement hors du dépôt et hors de tout poste client (coffre-fort / HSM / outil d’émission hors-ligne).
   - Le serveur de l’entreprise cliente reçoit uniquement la **clé publique SPKI PEM** via la variable d’environnement `REVETEMENT_LICENSE_PUBLIC_KEY`.
   - **Aucune clé privée, aucun secret de licence et aucun jeton hardcodé** n’existent dans le dépôt, le frontend Web, le client Windows Tauri ni l’application Android.
2. **Résilience hors-ligne** :
   - La vérification s’exécute intégralement en local contre la clé publique et la date système.
   - Une coupure Internet ou une panne temporaire ne bloque jamais une licence valide.
   - Une **période de grâce hors-ligne configurable (`graceDays`, 14 jours par défaut)** permet la continuité d’activité après l’échéance le temps d’activer le renouvellement.
3. **Mode évaluation / déploiement interne** :
   - Lorsque `REVETEMENT_LICENSE_PUBLIC_KEY` n’est pas définie et qu’aucune licence n’est stockée, l’API renvoie `DEV_UNRESTRICTED` afin de ne pas bloquer les environnements internes/prévisualisation sans recourir à de fausses clés.
   - Dès que la clé publique est configurée, l’activation exige une signature Ed25519 authentique liée à l’entreprise active (`companyId`).

---

## 2. Structure du jeton de licence signé

```json
{
  "payloadJson": "{\"licenseId\":\"LIC-2026-0001\",\"companyId\":\"default\",\"planCode\":\"PRO\",\"maxDevices\":5,\"graceDays\":14,\"issuedAt\":\"2026-01-01T00:00:00.000Z\",\"expiresAt\":\"2027-01-01T00:00:00.000Z\",\"features\":[\"offline-sync\",\"scf\"]}",
  "signatureB64": "<signature Ed25519 64 octets encodée en Base64>"
}
```

- La signature est vérifiée sur les **octets UTF-8 bruts exacts de `payloadJson`**, éliminant toute ambiguïté de canonicalisation JSON entre outils.
- Le jeton peut être soumis sous forme d’objet JSON brut ou encodé en Base64/Base64URL.
- Champs validés par `zod` : `licenseId`, `companyId`, `planCode` (`STANDARD` | `PRO` | `ENTERPRISE` | `TRIAL`), `maxDevices` (1–500), `graceDays` (0–90), `issuedAt`, `expiresAt`, `features`, `revoked`.

---

## 3. Cycle de vie et états

| État | Accès autorisé | Explication |
|---|---|---|
| `DEV_UNRESTRICTED` | Oui | Aucune clé publique configurée et aucune licence enregistrée |
| `ACTIVE` | Oui | Signature valide, entreprise concordante, avant `expiresAt` |
| `GRACE_PERIOD` | Oui (alerte) | Après `expiresAt` mais dans la fenêtre `expiresAt + graceDays` |
| `NOT_ACTIVATED` | Non (en mode strict) | Clé publique présente mais aucune licence activée |
| `EXPIRED` | Non | Au-delà de `expiresAt + graceDays` |
| `INVALID_SIGNATURE` | Non | Signature altérée, JSON invalide ou clé absente |
| `COMPANY_MISMATCH` | Non | `payload.companyId !== activeCompanyId` (`HTTP 403`) |
| `REVOKED` | Non | Licence marquée révoquée |

---

## 4. Limite et remplacement contrôlé des appareils

- Tables SQLite dédiées : `company_licenses` et `license_devices`.
- `POST /api/license/devices/register` vérifie le quota `maxDevices` de manière stricte et refuse tout dépassement avec `HTTP 409`.
- `POST /api/license/devices/:id/replace` (réservé `OWNER`/`ADMIN`) :
  - Exécute une transaction atomique (`BEGIN IMMEDIATE`) : crée le nouvel appareil `ACTIVE` et passe l’ancien en `REPLACED` avec `replaced_by_device_id`, `replaced_at` et `replaced_reason`.
  - Inscrit systématiquement l’opération dans `audit_events` (`LICENSE_DEVICE_REPLACED`).

---

## 5. Tests vérifiés (`server/tests/license.test.ts`)

Une paire de clés Ed25519 **éphémère en mémoire** est générée uniquement durant l’exécution du test :
- Mode `DEV_UNRESTRICTED` sans clé publique.
- Validation hors-ligne d’une licence authentique.
- Rejet d’un payload falsifié (`INVALID_SIGNATURE`) et d’une entreprise erronée (`COMPANY_MISMATCH` / `HTTP 403`).
- Période de grâce active (jour +9 sur 14 jours → autorisé, 5 j restants) et expiration stricte (jour +19 → bloqué).
- Enregistrement appareil jusqu’à la limite (`HTTP 409` au dépassement), remplacement tracé, et isolement complet entre deux entreprises.
