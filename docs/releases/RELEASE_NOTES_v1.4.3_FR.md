# REVÊTEMENT 1.4.3 — Notes de version

## Connexion et création de compte
- Nouvel écran d'accueil avec deux choix explicites : **Se connecter** et **Créer un compte**.
- Les demandes de création de compte collaborateur sont enregistrées en attente de validation par un administrateur.
- Un compte n'est créé qu'après approbation. Le rôle attribué est **Collaborateur (EMPLOYEE)**.
- Ajout d'un écran d'administration pour consulter, approuver ou rejeter les demandes.
- Limitation du nombre de demandes publiques et validation des champs côté serveur.

## Récupération d'accès
- La récupération du mot de passe reste assistée par l'administrateur.
- Aucun e-mail automatique de réinitialisation n'est annoncé ni simulé.

## Données et compatibilité
- Ajout additif de la table \`account_requests\` et de ses index au démarrage du serveur.
- Aucune suppression de table, aucun effacement des comptes et aucune réinitialisation des données métier.
- Les données existantes, les sessions, les documents et le dossier \`data\` doivent être conservés.

## Vérifications
- CI Web/Server, Windows et Android exécutée sur le commit de la fonctionnalité.
- Le test final de déploiement et le contrôle du lien public doivent être effectués sur le serveur Windows hébergeant l'instance.
