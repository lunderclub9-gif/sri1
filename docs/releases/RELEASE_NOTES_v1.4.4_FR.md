# REVÊTEMENT ERP 1.4.4 — Notes de version

**Type :** version cumulative de livraison et de stabilisation.  
**Plateformes visées :** Web/PWA, Windows (Tauri/NSIS), Android natif.

## Principaux changements inclus dans le code source livré

### Comptes et accès
- Écran d’accueil pour les utilisateurs non connectés avec les choix « Se connecter » et « Créer un compte ».
- Connexion par adresse e-mail ou nom d’utilisateur.
- Validation des demandes de création de compte et approbation par un administrateur avant l’attribution du rôle collaborateur.
- Conservation des rôles et permissions existants.

### Données multi-sociétés
- Contraintes d’unicité adaptées au périmètre société pour les données métier concernées.
- Renforcement du cloisonnement des données, notifications, synchronisation et opérations comptables entre sociétés.
- Tests d’acceptation couvrant des scénarios métier réalisés avec trois sociétés isolées.

### Comptabilité et finance
- Protection des écritures comptables validées : correction par contre-passation plutôt que modification ou suppression directe.
- Flux de trésorerie et ancienneté des créances/dettes exposés avec calculs en centimes entiers.
- Vérifications supplémentaires des rapprochements et cohérences comptables.

### Sauvegarde et récupération
- Contrôles d’intégrité SQLite et de clés étrangères dans la vérification des sauvegardes.
- Procédure de restauration à blanc (dry-run) et alertes en cas d’échec de sauvegarde.
- Documentation des procédures de sauvegarde, mise à jour et retour arrière.

### Livraison et documentation
- Versionnage synchronisé entre Web/Node, Tauri, Cargo et Android.
- Paquet de mise à jour serveur Windows versionné.
- Guides français d’installation, d’utilisation et d’administration, plus documentation de présentation et de due diligence.

## Vérifications

Les résultats de CI et les artefacts de cette version doivent être consultés dans la page GitHub Release et dans les exécutions GitHub Actions associées. Cette note ne remplace pas les journaux de CI et ne prétend pas qu’un test matériel Android ou un test physique Windows a été effectué si aucune preuve correspondante n’est publiée.

## Limites connues et conformité

- La récupération automatique du mot de passe par e-mail n’est pas disponible sans fournisseur e-mail configuré ; le parcours actuel oriente vers l’administrateur.
- Les règles SCF, G50, CNAS et IRG doivent être validées par un expert-comptable algérien qualifié avant tout usage déclaratif officiel.
- Les localisations France, Belgique, Canada, Royaume-Uni et États-Unis restent au stade de structure/architecture tant que les règles locales n’ont pas été complètement implémentées et validées.
- Les builds et signatures officiels Windows/Android doivent être confirmés par les workflows de cette version.

## Mise à jour

Consultez :
- [Guide d’installation 1.4.4](INSTALLATION_v1.4.4_FR.md)
- [Procédure de mise à jour du serveur 1.4.4](SERVER_UPDATE_v1.4.4_FR.md)

Téléchargez les binaires uniquement depuis la release officielle `v1.4.4` et vérifiez leurs empreintes SHA-256.
