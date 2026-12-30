# Mise à jour du serveur REVÊTEMENT — v1.4.4

## Contenu du paquet

`Revetement-Server-1.4.4.zip` contient le bundle Web/Node de production, les métadonnées npm et les scripts Windows nécessaires à la mise à jour du serveur.

Cette version formalise la livraison du code actuel sous le numéro 1.4.4. Elle ne nécessite pas de remplacer la base SQLite par une autre base de données.

## Précautions obligatoires

- Effectuez l’opération sur le PC Windows qui héberge réellement REVÊTEMENT.
- Planifiez une courte interruption du service.
- Assurez-vous de pouvoir gérer la tâche planifiée `RevetementERPServer`.
- Ne supprimez jamais `C:\RevetementData`.
- Ne remplacez pas le fichier `.env` par un fichier provenant de l’archive.
- Ne lancez pas `npm run reset:demo-data`.
- Conservez une sauvegarde vérifiée jusqu’à la fin des contrôles.

## Procédure

1. Téléchargez le fichier `Revetement-Server-1.4.4.zip` depuis la release officielle :
   https://github.com/lunderclub9-gif/sri1/releases
2. Vérifiez son empreinte SHA-256 avec le fichier `SHA256SUMS.txt` de la même release.
3. Extrayez l’archive dans un dossier temporaire. Le dossier racine du paquet est `revetement-server-update`.
4. Ouvrez PowerShell avec les droits nécessaires pour arrêter et redémarrer la tâche planifiée.
5. Exécutez depuis le dossier extrait :

```powershell
.\revetement-server-update\deploy\windows\update-server.ps1 -AppRoot "C:\Apps\REVETEMENT-NEW"
```

Adaptez `-AppRoot` uniquement si l’installation réelle se trouve dans un autre dossier.

## Ce que fait le script

Le script :
- vérifie les fichiers du paquet et lit sa version depuis `package.json`;
- vérifie que le dossier de données et la tâche planifiée existent ;
- arrête la tâche du serveur et attend la libération du port configuré ;
- sauvegarde l’application et le dossier de données dans `REVETEMENT-BACKUPS` ;
- remplace le dossier `dist` et les fichiers npm nécessaires ;
- conserve le fichier `.env` et les données métier ;
- redémarre la tâche et attend HTTP 200 sur `/api/health` ;
- restaure automatiquement le bundle et les fichiers applicatifs sauvegardés en cas d’échec détecté.

La restauration automatique du bundle ne remplace pas une procédure de récupération de base de données. En cas de problème de données, arrêtez le service et utilisez uniquement une sauvegarde cohérente vérifiée.

## Contrôles après mise à jour

Sur le PC serveur :

```powershell
Invoke-WebRequest http://127.0.0.1:3000/api/health -UseBasicParsing
Get-ScheduledTask -TaskName "RevetementERPServer"
Get-ScheduledTask -TaskName "RevetementZrokSupervisor"
```

Vérifiez ensuite le site public configuré par l’entreprise et les flux métier avec des comptes autorisés.

Pour l’instance existante :

https://revetement-dz.shares.zrok.io/

Un interstitiel Zrok « Visit Share » peut apparaître lors d’une première visite dans un navigateur utilisant le niveau gratuit.

## Retour arrière

Si le contrôle de santé échoue, le script tente de restaurer le bundle et les fichiers applicatifs précédents. Il laisse la sauvegarde dans le dossier `REVETEMENT-BACKUPS`.

Ne restaurez pas une ancienne copie de base de données par réflexe : cela pourrait effacer des transactions enregistrées après la sauvegarde. Vérifiez d’abord l’intégrité et l’intervalle temporel de la sauvegarde.

## Périmètre de cette livraison

Le numéro de version du paquet est 1.4.4. Les fonctionnalités et migrations réellement incluses sont celles du commit source auquel la release officielle est attachée. Ne déduisez pas l’existence d’une nouvelle fonction métier du seul changement de numéro de version.
