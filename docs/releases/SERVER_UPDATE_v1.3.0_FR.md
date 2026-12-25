# Mise à jour du serveur REVÊTEMENT — 1.3.0

## Sauvegarde obligatoire
1. Arrêter proprement le service REVÊTEMENT.
2. Sauvegarder la base SQLite, le dossier des documents téléversés et le fichier de configuration.
3. Conserver l'ancienne version serveur complète pour permettre un retour arrière.
4. Vérifier que la sauvegarde peut être lue avant de poursuivre.

## Installation
1. Télécharger et extraire `Revetement-Server-1.3.0.zip` dans un nouveau dossier de version.
2. Réutiliser les variables et secrets de la configuration existante.
3. Installer les dépendances de production selon le guide du dépôt.
4. Démarrer le serveur et attendre la fin des migrations automatiques.
5. Vérifier l'état de santé du serveur avant de reconnecter Windows et Android.

## Migration stock multi-entrepôts
- La table de soldes par entrepôt est ajoutée sans supprimer les tables existantes.
- Les quantités historiques de chaque article sont initialisées dans son entrepôt actuel.
- Les mouvements, réceptions et transferts mettent ensuite à jour les soldes par dépôt.
- Ne lancez aucun script de réinitialisation ou de nettoyage des données pendant cette mise à jour.

## Compatibilité et contrôle
- Conserver la base SQLite, les fichiers téléversés, les pièces et les paramètres.
- Tester la lecture des articles, les mouvements, les bons de commande et les transferts partiels.
- Tester un rapprochement bancaire sur une date historique dans un environnement de validation.
- Vérifier l'isolation des sociétés et l'accès aux données selon le rôle.
- Les taux TVA sont saisis explicitement; leur application doit être confirmée par le comptable selon le régime fiscal applicable.
- Les aperçus fiscaux et PDF produits par l'application ne constituent pas une certification réglementaire.

## Retour arrière
En cas d'échec, arrêter la nouvelle version, restaurer ensemble la base SQLite, les fichiers et la configuration depuis la même sauvegarde, puis redémarrer l'ancienne version. Ne mélangez pas une base migrée avec un ancien binaire sans procédure de restauration vérifiée.
