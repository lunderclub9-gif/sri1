# REVÊTEMENT 1.4.0 — Notes de version

## Android — rappels et dates

- Correction du traitement des notifications lorsque l'autorisation Android est refusée : les alertes restent en attente et peuvent être publiées après activation de l'autorisation.
- Le contrôle des règles de rappel côté serveur est déclenché avant la récupération des notifications, afin que les échéances nouvellement dues ne dépendent pas de l'ouverture d'un écran.
- Ajout de sélecteurs de date et d'heure natifs Material 3, avec affichage français et stockage des dates au format ISO attendu par l'API.
- Les dates de début et de fin des contrats, les dates/horaires de l'agenda et la prochaine maintenance des équipements utilisent désormais des sélecteurs plutôt que la saisie manuelle.

## Compatibilité et sécurité des données

- Les formats API et les données existantes sont conservés.
- Aucun effacement de base de données ni migration destructive.
- Les rappels restent soumis aux autorisations de notification Android, aux restrictions d'économie d'énergie du fabricant et à la disponibilité du serveur pour les règles métier distantes.

## Vérifications requises avant publication

- Tests unitaires Android et compilation de l'APK signé.
- Validation du comportement sur appareil Android réel : autorisation refusée puis accordée, application fermée, redémarrage, mode hors ligne et synchronisation.
