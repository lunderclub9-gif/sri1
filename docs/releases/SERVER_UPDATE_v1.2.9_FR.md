# Mise à jour du serveur REVÊTEMENT — 1.2.9

## Avant la mise à jour
1. Arrêter proprement le service serveur REVÊTEMENT.
2. Effectuer une sauvegarde de la base SQLite, du dossier des fichiers téléversés et du fichier de configuration `.env`.
3. Conserver une copie de la version serveur actuellement installée.

## Installation
1. Télécharger l'archive serveur fournie avec la version 1.2.9.
2. Extraire les fichiers dans un nouveau dossier de version.
3. Réutiliser la configuration existante sans publier ni partager les secrets.
4. Installer les dépendances de production selon le guide d'installation du dépôt.
5. Redémarrer le serveur et vérifier son état de santé ainsi que la connexion des clients Windows et Android.

## Données et sécurité
- Ne pas supprimer ni réinitialiser la base de données existante.
- Ne pas écraser les dossiers de documents ou de téléversements.
- Ne pas remplacer les paramètres de connexion ou secrets existants sans procédure documentée.
- En cas d'erreur, arrêter le nouveau serveur et restaurer la sauvegarde précédente.

## Notifications et historique
L'ordre de l'historique des cycles de surveillance est maintenant déterministe lorsque plusieurs cycles partagent le même horodatage. Les règles métier et les clés de déduplication ne changent pas.

## Vérification après mise à jour
- Vérifier l'état de santé du serveur.
- Vérifier l'accès au centre de notifications et l'historique des cycles.
- Vérifier la connexion des clients Windows et Android.
- Confirmer que les données, documents et paramètres existants sont conservés.
