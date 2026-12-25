# Compatibilité serveur REVÊTEMENT — 1.4.2

## Mise à jour applicative
La version 1.4.2 améliore l'écriture et le remplacement des fichiers dans le serveur :
- écriture asynchrone vers un fichier temporaire;
- renommage atomique après écriture complète;
- nettoyage des fichiers temporaires en cas d'échec;
- erreurs du moteur de rappels isolées de la réponse du téléversement.

## Base de données
- Aucun changement de schéma SQLite.
- Aucune migration requise.
- Aucune suppression ou réinitialisation de données.

Conservez le dossier de données et la configuration serveur existants. Une sauvegarde préalable reste recommandée. Les tests CI ne remplacent pas un test de téléversement réel sur le PC hébergeant le serveur.
