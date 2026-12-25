# REVÊTEMENT 1.4.1 — Notes de version

## Android — correction des sélecteurs date et heure

- Correction de la zone tactile des champs de date et d'heure : un appui sur toute la zone, y compris l'icône, ouvre désormais le sélecteur correspondant.
- Conservation des dialogues Material 3, du formatage français, des valeurs sélectionnées et des charges utiles API existantes.

## Compatibilité et sécurité des données

- Correction limitée à l'interface Android.
- Aucun changement serveur, base de données, migration ou format de synchronisation.
- Aucune suppression ni réinitialisation des données.

## Vérifications
- Tests unitaires Android et compilation de l'APK signé dans GitHub Actions.
- Tester sur appareil réel les champs date et heure dans l'agenda et les formulaires concernés.
