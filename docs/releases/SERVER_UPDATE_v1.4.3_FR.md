# Mise à jour du serveur REVÊTEMENT — 1.4.3

## Contenu
Cette version ajoute le flux de demande de création de compte, la validation administrateur et les endpoints associés.

## Base de données
Au prochain démarrage, le serveur exécute une migration SQLite additive :
- création de la table \`account_requests\` si elle n'existe pas;
- création des index nécessaires;
- aucune suppression ou réinitialisation des tables existantes;
- les comptes, projets, factures, documents, fichiers téléversés et paramètres existants sont conservés.

## Procédure recommandée
1. Planifiez une courte interruption et assurez-vous d'avoir accès au PC qui héberge le serveur.
2. Extrayez \`Revetement-Server-1.4.3.zip\` dans un dossier temporaire. Le dossier extrait contient \`revetement-server-update\`.
3. Ouvrez PowerShell sous le même compte Windows qui gère la tâche planifiée du serveur.
4. Exécutez le script fourni en indiquant le dossier d'installation réel :
   \`.\revetement-server-update\deploy\windows\update-server.ps1 -AppRoot "C:\Apps\REVETEMENT-NEW"\`
5. Le script arrête la tâche planifiée \`RevetementERPServer\`, attend l'arrêt du port local, sauvegarde le dossier de données et les fichiers applicatifs, remplace le bundle, redémarre la tâche et vérifie \`/api/health\`.
6. Conservez le dossier de sauvegarde affiché par le script jusqu'à validation de la connexion Windows, Android et du site public.

## Sécurité et conservation
- Le script refuse de continuer si la tâche planifiée attendue ou les fichiers de mise à jour sont absents.
- Le dossier \`.env\` n'est pas remplacé.
- Le dossier de données est sauvegardé séparément et n'est jamais remplacé par le contenu du ZIP.
- Si le contrôle de santé échoue, le script restaure les fichiers applicatifs précédents et redémarre le serveur.
- Ne partagez jamais le dossier \`data\`, les sauvegardes ou le fichier \`.env\`.

Le déploiement réel doit être confirmé depuis le PC serveur. La réussite des tests CI ne prouve pas à elle seule que le serveur public a été mis à jour.
