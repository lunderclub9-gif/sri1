# Guide Complet d’Utilisation et d’Administration — REVÊTEMENT ERP (Français)

Ce guide permet à une nouvelle entreprise de déployer, configurer et utiliser **REVÊTEMENT ERP** au quotidien sans assistance développeur. Il complète les guides dédiés existants : `docs/USER_GUIDE_FR.md`, `docs/ADMIN_GUIDE_FR.md`, `docs/DEPLOYMENT_WINDOWS_FR.md` et `docs/BACKUP_RESTORE.md`.

---

## 1. Installation

### Windows (poste bureau client)
1. Téléchargez l’installeur officiel `Revetement-Setup-<version>.exe` depuis la page des releases GitHub (vérifiez l’empreinte **SHA-256** dans `SHA256SUMS.txt`).
2. Double-cliquez sur l’exécutable et suivez l’assistant d’installation en français.
3. Lancez **REVÊTEMENT ERP** depuis le menu Démarrer ou le raccourci Bureau. Aucun terminal PowerShell/CMD n’est requis pour les utilisateurs.

### Windows (serveur local principal)
- Consultez `docs/DEPLOYMENT_WINDOWS_FR.md` pour l’installation du serveur local Node.js 22 + reverse proxy HTTPS (Caddy), afin de préserver la base SQLite locale et la compatibilité hors-ligne.
- Pour une mise à jour serveur sans perte de données, utilisez `deploy/windows/update-server.ps1` et la notice `SERVER_UPDATE_FR.md` de la release.

### Android (application mobile compagnon)
1. Téléchargez `Revetement-Android-<version>.apk` depuis la release officielle (vérifiez son SHA-256).
2. Autorisez l’installation depuis cette source si Android le demande, puis installez l’application.
3. Au premier lancement, saisissez l’adresse HTTPS du serveur de votre entreprise (si elle n’est pas préconfigurée).

### Web (navigateur)
- Ouvrez simplement l’adresse HTTPS fournie par votre administrateur dans Chrome, Edge, Firefox ou Safari récent.

---

## 2. Premier lancement

Sur l’écran d’accueil sans session active, deux choix clairs sont toujours affichés :
1. **Se connecter** — pour les utilisateurs disposant déjà d’un compte.
2. **Créer un nouveau compte** — pour un nouvel utilisateur ou un premier administrateur.

Votre session est conservée de manière sécurisée lors de la fermeture et réouverture de l’application tant qu’elle reste valide. En cas d’expiration ou de déconnexion, l’application revient systématiquement à cet écran à deux options.

---

## 3. Création de compte et connexion

1. Cliquez sur **Créer un nouveau compte**.
2. Renseignez votre nom complet, votre adresse e-mail ou nom d’utilisateur, un mot de passe robuste (8 caractères minimum) et la confirmation du mot de passe.
3. L’application vérifie automatiquement l’absence de doublon et affiche un message de confirmation ou d’erreur explicite.
4. En cas d’oubli de mot de passe, utilisez **Mot de passe oublié** sur l’écran de connexion pour déclencher la procédure de récupération.
5. L’icône œil permet d’afficher/masquer le mot de passe saisi.

---

## 4. Configuration initiale d’une société

1. Connectez-vous avec un compte **Propriétaire** (`OWNER`).
2. Dans le sélecteur de société ou **Administration → Sociétés**, créez ou sélectionnez votre entité (raison sociale, devise `DZD` par défaut, pays `DZ` pour les paramètres SCF/TVA/G50).
3. Renseignez vos informations légales (NIF, NIS, RC, AI, adresse, logo et couleur d’accent si vous utilisez le mode marque blanche).
4. Vérifiez les activités métiers actives dans **Administration → Activités** (ex. Sablage, Peinture industrielle, Revêtement époxy).
5. Configurez vos comptes bancaires et caisses dans **Finance → Comptes** avant de saisir des règlements.

Chaque société possède ses propres données strictement isolées (clients, fournisseurs, devis, factures, stocks, achats, employés, projets, écritures comptables, notifications et périodes).

---

## 5. Gestion des utilisateurs et des rôles

Rendez-vous dans **Administration → Utilisateurs** :
1. Créez les comptes de vos collaborateurs ou approuvez les demandes de compte en attente.
2. Attribuez un rôle adapté à chaque fonction :
   - **Propriétaire** (`OWNER`) : accès complet, création de sociétés, sauvegardes, licences et suppression critique.
   - **Administrateur** : gestion des utilisateurs, paramètres et audit.
   - **Responsable / Chef de chantier** : pilotage chantiers, planning, équipes et consommations.
   - **Comptable** : facturation, dépenses, rapprochement bancaire, comptabilité SCF et déclarations G50.
   - **Collaborateur** : tâches assignées, journal de terrain et consultations limitées.
3. En cas de départ d’un employé ou de perte de téléphone, suspendez son compte ou révoquez l’appareil dans **Administration → Appareils** : l’accès est immédiatement coupé côté serveur.

---

## 6. Comptabilité (SCF, journaux, états et clôtures)

Ouvrez le module **Comptabilité** :
1. **Plan comptable** : référence SCF préchargée (classes 1 à 7).
2. **Saisie d’écritures** : choisissez la date, le journal (`AC`, `VT`, `BQ`, `CA`, `OD`, etc.), le libellé et les lignes équilibrées (débit = crédit au centime près).
3. **Immutabilité** : toute écriture validée ne peut être ni modifiée ni supprimée (retour `409`). Utilisez l’action **Contrepasser** pour enregistrer une écriture d’extourne traçable.
4. **États financiers** : consultez en temps réel la **Balance générale**, le **Grand livre**, le **Compte de résultat**, le **Bilan**, les **Flux de trésorerie (classe 5)** et la **Balance âgée clients/fournisseurs (411 / 401)**.
5. **Clôture de période** : clôturez chaque mois (`AAAA-MM`) indépendamment par société.
6. **Fiscalité (Algérie / G50)** : la prévisualisation G50 calcule TVA collectée, TVA déductible et applique la règle du seuil espèces (1 000 000 DA TTC). **Important** : faites toujours valider vos déclarations par un expert-comptable agréé avant dépôt réglementaire.

---

## 7. Stock, dépôts et achats

Ouvrez le module **Stock & Achats** :
1. Créez vos **Fournisseurs** dans **CRM / Partenaires**.
2. Ajoutez vos **Produits** (SKU unique par société, unité, seuil d’alerte, coût unitaire, dépôt principal).
3. Créez un **Bon de commande** lié à un fournisseur (et éventuellement un chantier).
4. À la livraison, cliquez sur **Réceptionner** : le stock disponible augmente automatiquement, la dépense fournisseur est générée et le coût réel du chantier est mis à jour.
5. Utilisez **Mouvements** (`IN` / `OUT`) pour les sorties chantiers et **Transferts** pour déplacer des quantités entre dépôts sans modifier le total société.

---

## 8. Gestion de projets et rentabilité

1. Créez un **Client** dans **CRM / Partenaires**, puis un **Devis** dans **Finance** (ou directement un **Chantier** dans **Projets**).
2. Un devis accepté peut être **Converti en Facture** ou **Converti en Chantier** en un clic.
3. Suivez les phases, les contrôles qualité, le journal de chantier et les sorties matériaux rattachées.
4. Consultez l’onglet **Rentabilité** pour comparer le budget prévu, le chiffre d’affaires facturé et les coûts réels cumulés (achats, dépenses et sorties stock).

---

## 9. Sauvegarde, vérification et restauration

Rendez-vous dans **Administration → Sauvegardes** (réservé au Propriétaire) :
1. **Créer une sauvegarde** : génère une archive SQLite cohérente à chaud, copie les fichiers joints (`uploads`) et calcule les empreintes SHA-256 dans un manifeste.
2. **Vérifier** : contrôle l’intégrité SQLite, les clés étrangères (`foreign_key_check`), le manifeste et tous les fichiers joints.
3. **Test à blanc** : restaure la sauvegarde dans une base **temporaire isolée** sans toucher aux données actives et affiche les compteurs de lignes par table principale.
4. **Restaurer** : exige une sauvegarde valide, crée automatiquement un instantané `pre_restore_*.sqlite` avant remplacement, puis restaure la base et les pièces jointes.
5. **Alertes automatiques** : si une sauvegarde planifiée échoue, une notification urgente est émise au Propriétaire. Copiez régulièrement `data/backups` vers un disque externe chiffré ou stockage hors site.

---

## 10. Administration et contrôle système

- **État du système** (`Administration → État du système`) : exécute les contrôles de cohérence multi-sociétés, vérifie les packs de localisation actifs et liste les contraintes d’unicité.
- **Journal d’audit** : trace les connexions, créations/modifications sensibles, décisions d’approbation et opérations de sauvegarde.
- **Licences & modules** : permet d’appliquer une licence hors-ligne signée (Ed25519) et d’activer uniquement les modules correspondant à votre formule commerciale.

---

## 11. Dépannage rapide

| Symptôme | Cause probable | Solution |
| :--- | :--- | :--- |
| Impossible de se connecter sur mobile ou bureau | Serveur éteint, URL HTTPS erronée ou pare-feu | Vérifiez que le PC serveur tourne, testez `/api/health` dans un navigateur et vérifiez le port 443. |
| « Identifiants invalides » | Mauvais mot de passe ou espace en trop | Vérifiez le champ e-mail/nom d’utilisateur, utilisez l’icône œil ou **Mot de passe oublié**. |
| Modification d’écriture comptable refusée (`409`) | Écriture déjà validée (règle d’immutabilité) | Utilisez **Contrepasser** pour créer une écriture corrective équilibrée. |
| Transfert de stock refusé (`409`) | Stock insuffisant dans le dépôt source | Vérifiez le solde par dépôt dans **Stock** avant de relancer le transfert. |
| Échec d’une sauvegarde automatique | Espace disque insuffisant ou droits dossier | Libérez de l’espace disque, vérifiez les droits sur `data/backups` et lancez **Vérifier** puis **Test à blanc**. |
| Ancienne version affichée dans le navigateur | Cache navigateur / PWA | Rechargez de force (`Ctrl+F5`) ou fermez et rouvrez l’application bureau. |
