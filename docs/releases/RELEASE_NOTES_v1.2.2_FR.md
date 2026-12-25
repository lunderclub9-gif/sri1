# REVÊTEMENT ERP — Notes de version v1.2.2

**Date :** 23 décembre 2026  
**Version :** 1.2.2  
**Android :** `dz.revetement.companion`, versionCode `122`  
**Dépôt :** `lunderclub9-gif/revatemnt`

## Nouveautés et corrections

### Administration et guides commerciaux
- Amélioration de la navigation par onglets du panneau Administration.
- Remplacement de l'ancien lecteur de documentation technique par des guides commerciaux structurés en français : guide d'utilisation, guide d'administration et continuité/sauvegardes.
- Les documents internes d'ingénierie et d'exploitation restent séparés des guides destinés aux utilisateurs.
- L'API de diagnostic d'administration expose uniquement les informations opérationnelles nécessaires à l'interface, sans divulguer les détails internes de plateforme ou de configuration Supabase.

### Compagnon Android
- File d'envoi hors ligne persistante et protégée contre les accès concurrents.
- Reprise automatique de l'envoi des notes, tâches et événements d'agenda lorsque le réseau redevient disponible, avec contraintes réseau pour les tâches en arrière-plan.
- Messages d'erreur réseau reformulés en français.
- Conservation de l'identifiant de paquet `dz.revetement.companion`, du stockage de session chiffré et de la compatibilité avec les installations précédentes.
- La compilation CI vérifie également la présence des ressources d'icône et de notification de l'application.

### Préparation Windows
- Réparation du workflow de construction Windows afin de restaurer et vérifier les dépendances natives optionnelles épinglées avant la compilation.
- L'application Windows reste un client de bureau léger connecté au serveur central. L'installateur ne contient pas le serveur Node.js.

## Serveur central et données

Le serveur central est déployé séparément sur le PC Windows de l'entreprise. Il utilise Node.js et SQLite locale, avec les données conservées dans `C:\RevetementData`, et reste accessible via :

`https://revetement-dz.shares.zrok.io`

Cette version cliente ne migre pas les données vers Supabase et ne remplace ni la base SQLite, ni les sauvegardes, ni les documents téléversés, ni le partage zrok. Le PC serveur doit rester allumé et connecté à Internet pour l'accès distant.

## Installation et mise à jour

- **Windows :** installez `Revetement-Setup-1.2.2.exe`. L'application se connecte au serveur central existant ; elle n'installe pas le serveur.
- **Android :** installez `Revetement-Android-1.2.2.apk`. Le paquet et le certificat de signature de production restent identiques afin de permettre la mise à jour de l'application existante.
- Vérifiez les empreintes SHA-256 fournies dans `SHA256SUMS.txt` avant d'exécuter ou d'installer les fichiers.

## Limites connues

- Le compagnon Android est une application mobile légère pour la connexion et les opérations terrain ciblées ; l'ERP web complet reste accessible depuis le navigateur du téléphone.
- Les tests automatisés et la construction CI ne remplacent pas la validation finale sur le PC Windows et le téléphone Android réels de l'entreprise.
- L'installateur Windows n'est pas signé Authenticode ; Windows SmartScreen peut afficher un avertissement. Vérifiez son empreinte SHA-256 avant de l'exécuter.
- L'accès distant dépend de la disponibilité du PC serveur, de sa connexion Internet et du partage zrok.
