# REVÊTEMENT ERP — Architecture Hors Ligne, Synchronisation, Notifications & Caméra

> Document technique et opérationnel (v1.2.8) — **100 % déterministe, sans dépendance IA**.

---

## 1. Architecture hors ligne (Web / Windows WebView2 & Android)

### 1.1 Web / Windows Bureau (WebView2 / Tauri)
- **Stockage persistant local (`src/services/offlineStore.ts`)** :
  - **File d’opérations (`outbox`)** et **file de photos (`photoQueue`)** stockées dans IndexedDB (`revetement_offline_v1`) avec repli `localStorage` pour la persistance immédiate.
  - **Instantané métier (`snapshot`)**, identifiant d’appareil (`deviceId`), curseur de synchronisation incrémentale (`lastSyncAt`) et profil utilisateur en cache (`cachedUser`) pour permettre un démarrage honnête en mode hors ligne.
  - **Politique de déconnexion sécurisée** : `clearOfflineCacheForLogout()` efface le profil et le cache de lecture, mais **préserve** les files d’envoi locales (`outbox` et `photoQueue`) tant qu’elles n’ont pas été synchronisées afin d’éviter toute perte de saisie terrain.
- **Reprise automatique** : déclenchée au retour réseau (`online`), après chaque mise en file (`rvt:outbox-updated`), manuellement via **Synchroniser maintenant**, et toutes les 60 secondes tant que la session est ouverte.

### 1.2 Android (Kotlin / Jetpack Compose)
- **Cache local atomique (`LocalSnapshotStore.kt`)** : écriture atomique par fichier temporaire puis renommage (`AtomicFile`/tmp-replace) pour éviter toute corruption en cas de fermeture brutale ou batterie vide.
- **File locale durable (`OfflineOutbox.kt`)** : supporte `POST` et `PATCH` (dont `/api/hr/employees` et `/api/projects`), `expectedVersion`, `deviceId`, clés d’idempotence et backoff exponentiel borné à 5 minutes (`computeOutboxRetryDelayMs`).
- **Tâche de fond hors ligne (`LocalReminderWorker`)** : planifiée via `WorkManager` avec `NetworkType.NOT_REQUIRED` pour évaluer localement les échéances (tâches, chantiers, contrats, documents, stock) même sans réseau.

---

## 2. Frontières strictes : hors ligne vs serveur obligatoire

Pour garantir l’intégrité comptable, juridique et d’inventaire, **toutes les actions ne sont pas autorisées hors ligne**. Cette règle est appliquée **côté client et côté serveur** (`POST /api/sync/push` renvoie explicitement `POLICY_REJECTED`) :

| Action | Hors ligne | Raison |
| :--- | :---: | :--- |
| Consultation des données mises en cache | **Oui** | Instantané local RBAC-scopé |
| Création / modification RH (`EMPLOYEE_CREATE`, `EMPLOYEE_UPDATE`) | **Oui (file d’attente)** | Clé d’idempotence + contrôle de version `expectedVersion` |
| Tâches (`TASK_CREATE`, `TASK_STATUS`, `TASK_COMMENT`), Notes, Agenda, Projets | **Oui (file d’attente)** | Fusion 3-voies sans perte sur champs disjoints |
| Photos & justificatifs (`DOCUMENT_UPLOAD`) | **Oui (file d’attente)** | Compression JPEG locale + `clientDocumentId` unique |
| **Opérations financières / facturation (`FINANCE_TRANSACTION`)** | **Non — Serveur requis** | Numérotation légale, TVA, intégrité de trésorerie |
| **Approbations & validations (`APPROVAL_DECISION`)** | **Non — Serveur requis** | Traçabilité et séparation des tâches |
| **Mouvements de stock (`STOCK_MOVEMENT`)** | **Non — Serveur requis** | Prévention des stocks négatifs et historique CMUP |
| **Opérations de paie (`PAYROLL_OPERATION`)** | **Non — Serveur requis** | Conformité sociale et calcul centralisé |

---

## 3. Protocole de synchronisation incrémentale multi-appareils

Routes serveur sécurisées (`server/routes/sync.ts`), authentifiées et soumises au contrôle d’accès par rôle (RBAC) :

1. **`GET /api/sync/status`** : retourne `serverTime`, `syncProtocolVersion` (`2`), `openConflictsCount` et la matrice `policies`.
2. **`GET /api/sync/pull?since=<ISO>`** : retourne uniquement les enregistrements modifiés depuis `since` (ou un instantané complet si absent), strictement filtrés selon le rôle de l’utilisateur.
3. **`POST /api/sync/push`** : traite jusqu’à 50 opérations avec :
   - **Déduplication idempotente** (`sync_operations.idempotency_key`) : tout rejeu renvoie `DUPLICATE` sans créer de doublon.
   - **Contrôle RBAC** par opération (`FORBIDDEN` si permissions insuffisantes).
   - **Vérification de politique hors ligne** (`POLICY_REJECTED` pour finance/stock/approbation/paie).
   - **Concurrence optimiste** (`expectedVersion`) et détection de conflits.
   - Statuts possibles par opération : `SYNCED`, `DUPLICATE`, `CONFLICT`, `POLICY_REJECTED`, `FORBIDDEN`, `ERROR`.
4. **`GET /api/sync/conflicts`** : retourne la liste (`SyncConflictRecord[]`) des conflits ouverts accessibles à l’utilisateur (tous pour `OWNER`/`ADMIN`, ses propres conflits pour les autres rôles).
5. **`POST /api/sync/conflicts/:id/resolve`** : résout un conflit (`KEEP_LOCAL`, `KEEP_SERVER`, ou `MERGE_SAFE`) avec journalisation d’audit (`SYNC_CONFLICT_RESOLVED`).

### Politique de gestion des conflits (jamais de « dernier écrit gagne » silencieux)
- **Fusion 3-voies sûre (`planSafeMerge`)** : si l’appareil A modifie le *téléphone* et l’appareil B modifie le *département* par rapport à la même base, les deux modifications sont fusionnées automatiquement.
- **Conflit réel** : si deux appareils modifient le même champ de façon divergente, le serveur crée une entrée dans `sync_conflicts`, bloque l’écrasement silencieux (`CONFLICT` / HTTP `409`) et l’affiche dans le **Centre de synchronisation & hors ligne** (`Comparaison côte à côte` + choix explicite).

---

## 4. Analyse de repli réseau local (LAN) & disponibilité serveur

Il est essentiel de distinguer quatre situations différentes avant de déployer un mode local :

1. **Coupure Internet (FAI) mais réseau local (Wi-Fi/Ethernet) actif et serveur hébergé sur site** :
   - Les postes Windows et téléphones Android connectés au même LAN peuvent continuer à joindre le serveur local via son adresse IP/hostname LAN (`http://<ip-serveur>:3000` ou HTTPS interne).
   - *Recommandation* : configurer un bail DHCP statique (ou DNS interne) pour le serveur central.
2. **Coupure Internet avec serveur central hébergé dans le cloud** :
   - Le serveur est temporairement injoignable. **Ne pas basculer automatiquement** vers un « second serveur vide » : cela créerait un split-brain (bases divergentes).
   - Les clients doivent rester sur leur **cache local** + file d’attente idempotente jusqu’au retour de la connexion.
3. **Panne du serveur central (processus arrêté ou crash matériel)** :
   - Même si le réseau local fonctionne, aucune synchronisation serveur n’est possible. Les clients passent en mode hors ligne honnête et conservent les saisies autorisées dans leur file locale.
   - Restauration requise depuis la dernière sauvegarde automatique SQLite vérifiée (`data/backups/`).
4. **Serveur éteint volontairement (hors horaires / coupure électrique)** :
   - Aucun repli LAN ne peut remplacer un serveur éteint. Seule l’évaluation locale des rappels (`LocalReminderWorker` sur Android, `evaluateOfflineReminders` sur Web/Windows) et la mise en file des actions éligibles restent opérationnelles.

> **Règle d’or d’architecture** : conserver **une seule base de vérité autoritaire** (le serveur central). Tout basculement LAN vers une seconde base de données indépendante sans réplication transactionnelle crée un risque majeur de doublons comptables et de perte de données.

---

## 5. Notifications, rappels, sons & limites OS honnêtes

- **États enrichis** :
  - **Report (*Snooze*)** : `1h`, `4h`, `Demain`, `3j` (stockés côté serveur dans `notifications.snoozed_until`). Les alertes reportées sortent du compteur non lu jusqu’à l’échéance du report.
  - **Traitée (*Completed*)** : `notifications.completed_at` marque définitivement une alerte comme traitée (avec bouton *Rouvrir*).
  - **Préférences utilisateur** : `soundEnabled` (*Son des notifications*) et `repeatOverdueEnabled` (*Relancer les échéances dépassées*).
- **Évaluation hors ligne** :
  - Web/Windows : `evaluateOfflineReminders()` réutilise `evaluateReminderRules()` sur l’instantané local.
  - Android : `LocalReminderWorker` réutilise `LocalSnapshotStore.evaluateLocalDueAlerts()` sans réseau et applique `setSilent(!prefs.soundEnabled)`.
- **Limites OS documentées honnêtement** :
  - **Android** : un arrêt forcé (*Force Stop*), le mode *Économie d’énergie* agressif de certains constructeurs ou la révocation de `POST_NOTIFICATIONS` peuvent retarder ou bloquer les notifications en arrière-plan. Elles sont systématiquement resynchronisées à la réouverture de l’application.
  - **Windows / WebView2 / Navigateur** : les notifications système dépendent de l’autorisation du navigateur/OS, de l’état ouvert/réduit de l’application et du mode *Ne pas déranger / Concentration* de Windows. Le volume et la sonnerie finale dépendent toujours des réglages système.

---

## 6. Capture caméra, compression & envoi différé

- **Confidentialité & autorisation** : en-tête HTTP `Permissions-Policy: camera=(self), microphone=(), geolocation=()`. La caméra n’est **jamais** ouverte automatiquement ; une fenêtre d’explication claire précède la demande d’autorisation (`CameraCaptureModal.tsx`).
- **Repli galerie / fichiers** : disponible à tout moment si l’appareil n’a pas de caméra ou si l’autorisation est refusée.
- **Compression & lisibilité** : redimensionnement maximal à `1600px` et compression JPEG qualité `0.82` (`src/services/cameraService.ts`). Aperçu avant validation, boutons *Reprendre*, *Supprimer* et *Confirmer*.
- **Fiabilité hors ligne** : chaque photo reçoit un `clientDocumentId` unique (`doc-mobile-<uuid>`). En cas d’absence de réseau, la photo est conservée dans IndexedDB et téléversée automatiquement dès le retour de la connexion. Le serveur déduplique strictement sur `clientDocumentId`.
- **Intégration** : disponible depuis **Documents & Archives** et depuis le tiroir de pièces jointes contextuel (`EntityDocumentsDrawer.tsx`).

---

## 7. Reprise après redémarrage, sauvegarde & restauration

1. **Redémarrage client** : les files `outbox` et `photoQueue` survivent au rafraîchissement et au redémarrage de l’application (IndexedDB / stockage interne Android).
2. **Migrations SQLite additives et idempotentes** (`server/db.ts`) : aucune colonne ou donnée existante n’est supprimée lors de la mise à niveau v1.2.8.
3. **Sauvegarde serveur** : copies SQLite vérifiées automatiquement dans `data/backups/`. Avant toute restauration, arrêter le serveur, copier la sauvegarde souhaitée sur `data/revetement.sqlite` (en conservant une copie de sécurité de l’ancienne base), puis redémarrer le serveur et demander aux postes clients de lancer **Synchroniser maintenant**.
4. **Tests automatisés** : `npm test` exécute la suite complète (79 tests unitaires et d’intégration couvrant les règles métier, la sécurité RBAC, l’idempotence, la fusion 3-voies, la résolution de conflits, le report/clôture des notifications et la déduplication des photos).
