# REVÊTEMENT ERP — Version 1.2.9

## Corrections Android
- Correction de la compatibilité de l'écran Administration avec le composant de barre de titre Compose.
- Stabilisation des actions de changement d'état des tâches afin d'éviter une combinaison de mises en page Compose imbriquées.

## Administration et navigation
- Conservation de la navigation mobile native par groupes repliables et dépliables.
- Conservation des contrôles d'accès et des sections autorisées selon le rôle.

## Notifications
- Tri déterministe de l'historique des cycles de surveillance lorsque plusieurs cycles partagent le même horodatage.
- La correction stabilise l'ordre d'affichage et le test de non-duplication; elle ne modifie pas les règles métier ni les clés de déduplication.

## Mise à jour Android
- Ajout de la recherche et du téléchargement de mise à jour depuis l'écran Profil & Sync, avec contrôle de signature et confirmation d'installation Android.
- L'installation conserve l'identité du package et les données locales existantes.
- Windows: le socle de mise à jour automatique signé n'est pas activé; la signature Tauri persistante reste à configurer.

## Compatibilité et données
- Version Windows, serveur et Android harmonisée : 1.2.9.
- Android applicationId conservé : `dz.revetement.companion`.
- Android versionCode : `129`.
- Aucun changement de schéma de base de données ni de contrat API n'est prévu dans cette livraison.

## Validation
Consulter les workflows GitHub Actions et les assets de la release pour les résultats réels des tests, builds, signatures et empreintes SHA-256. Ne pas considérer les builds CI comme un test sur appareil Android physique.
