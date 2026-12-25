# Compatibilité serveur REVÊTEMENT — 1.4.0

## Aucun remplacement serveur requis pour les changements Android de 1.4.0
Cette version apporte principalement des améliorations Android pour les sélecteurs date/heure et le traitement des notifications. Elle conserve les appels API existants et ne requiert pas de migration de base de données serveur.

## Avant toute mise à jour serveur indépendante
1. Arrêter proprement le service REVÊTEMENT.
2. Sauvegarder la base SQLite, le dossier des documents téléversés et le fichier de configuration.
3. Conserver l'ancienne version serveur complète pour permettre un retour arrière.
4. Vérifier que la sauvegarde peut être lue avant de poursuivre.

## Vérification après déploiement
- Vérifier l'état de santé du serveur.
- Vérifier que les clients Windows et Android peuvent se connecter et synchroniser.
- Vérifier que les règles de surveillance et les notifications peuvent être récupérées par un client Android autorisé.
- Ne supprimez pas les données, les fichiers téléversés, les secrets ou la configuration.

## Notifications Android
L'application Android exécute le contrôle de surveillance avant de récupérer les notifications. La disponibilité des rappels dépend du serveur, des autorisations Android et de l'exécution périodique de WorkManager. Le système Android ou les réglages d'économie d'énergie du fabricant peuvent retarder les tâches; cette version ne promet pas une livraison garantie à la minute près lorsque l'application est fermée.
