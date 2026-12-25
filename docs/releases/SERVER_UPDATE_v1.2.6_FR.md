# REVÊTEMENT ERP v1.2.6 — Mise à jour du serveur Windows

## Contenu
Le paquet serveur v1.2.6 contient le bundle de production compilé, les manifestes npm et le script de démarrage Windows. Il ne doit pas remplacer votre fichier .env, la base SQLite, les uploads, les sauvegardes, les journaux ou les secrets.

## Avant toute opération
1. Identifiez le dossier réellement utilisé par la tâche planifiée RevetementERPServer.
2. Sauvegardez la base SQLite et les fichiers téléversés, puis vérifiez la sauvegarde.
3. Conservez le fichier .env, le dossier de données, les uploads, les sauvegardes et les journaux.

```powershell
(Get-ScheduledTask -TaskName "RevetementERPServer").Actions |
  Format-List Execute, Arguments, WorkingDirectory
```

## Arrêt
```powershell
Stop-ScheduledTask -TaskName "RevetementERPServer"
```
Confirmez que le processus du serveur est arrêté avant de remplacer les fichiers. Ne terminez pas un processus Node sans vérifier son chemin de commande.

## Installation
1. Extrayez le ZIP dans un dossier temporaire.
2. Copiez le contenu de revetement-server-update\dist vers le dossier dist de l'installation serveur.
3. Remplacez package.json, package-lock.json et deploy\windows\start-server.ps1 avec les versions du paquet.
4. Ne remplacez pas .env, la base SQLite, uploads, backups, logs ou les données utilisateur.

Adaptez les chemins à l'installation réelle. N'utilisez pas un chemin supposé.

## Redémarrage et contrôle
```powershell
Start-ScheduledTask -TaskName "RevetementERPServer"
Start-Sleep -Seconds 5
Invoke-RestMethod "http://127.0.0.1:3000/api/health"
Get-ScheduledTask -TaskName "RevetementERPServer" | Select-Object TaskName, State
```
Vérifiez également l'accès distant. Le tunnel zrok reste indépendant du processus Node.

## Retour arrière
Arrêtez la tâche, restaurez les anciens fichiers applicatifs depuis la sauvegarde, puis redémarrez et contrôlez /api/health. Ne restaurez pas la base SQLite sauf si une corruption est confirmée et après analyse.
