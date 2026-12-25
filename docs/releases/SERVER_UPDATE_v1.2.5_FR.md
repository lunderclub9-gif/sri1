# REVÊTEMENT ERP v1.2.5 — Mise à jour du serveur Windows

## Contenu
`Revetement-Server-1.2.5.zip` contient le bundle de production compilé (API Express et interface web), les manifestes npm et le script de démarrage Windows. Il ne contient ni `.env`, ni base SQLite, ni uploads, ni sauvegardes, ni `node_modules`, ni secrets.

## Avant toute opération
1. Identifiez le dossier réellement utilisé par la tâche planifiée `RevetementERPServer`.
2. Sauvegardez la base SQLite et les fichiers téléversés ; vérifiez la sauvegarde.
3. Conservez le chemin `REVETEMENT_DATA_DIR`, le fichier `.env`, les journaux et les dossiers de sauvegarde.

Affichez le chemin réel de lancement :
```powershell
(Get-ScheduledTask -TaskName "RevetementERPServer").Actions |
  Format-List Execute, Arguments, WorkingDirectory
```

## Arrêt
Dans PowerShell administrateur :
```powershell
Stop-ScheduledTask -TaskName "RevetementERPServer"
```
Confirmez que le processus REVÊTEMENT est arrêté avant de remplacer les fichiers. Ne terminez pas un processus Node sans avoir vérifié son chemin de commande.

## Installation du bundle
1. Extrayez le ZIP dans un dossier temporaire.
2. Copiez le contenu du dossier `revetement-server-update\dist` vers le dossier `dist` de l'installation serveur.
3. Remplacez `package.json`, `package-lock.json` et `deploy\windows\start-server.ps1` avec les fichiers du paquet.
4. Ne remplacez pas `.env`, la base SQLite, `uploads`, `backups`, `logs` ou `node_modules`.

Exemple à adapter au chemin réel :
```powershell
$ServerRoot = "C:\CHEMIN_REEL_DU_SERVEUR"
$BundleRoot = "C:\Temp\Revetement-Server-1.2.5\revetement-server-update"
Copy-Item (Join-Path $BundleRoot "dist\*") (Join-Path $ServerRoot "dist") -Recurse -Force
Copy-Item (Join-Path $BundleRoot "package.json") (Join-Path $ServerRoot "package.json") -Force
Copy-Item (Join-Path $BundleRoot "package-lock.json") (Join-Path $ServerRoot "package-lock.json") -Force
New-Item -ItemType Directory -Force -Path (Join-Path $ServerRoot "deploy\windows") | Out-Null
Copy-Item (Join-Path $BundleRoot "deploy\windows\start-server.ps1") (Join-Path $ServerRoot "deploy\windows\start-server.ps1") -Force
```

## Redémarrage et contrôle
```powershell
Start-ScheduledTask -TaskName "RevetementERPServer"
Start-Sleep -Seconds 5
Invoke-RestMethod "http://127.0.0.1:3000/api/health"
Get-ScheduledTask -TaskName "RevetementERPServer" | Select-Object TaskName, State
```
Vérifiez ensuite l'accès distant depuis un autre réseau. Le tunnel zrok reste un service séparé du serveur Node.

## Schéma et données
Les nouveautés v1.2.5 utilisent le contrat existant des documents et les champs RH déjà disponibles. Aucun reset de données ni migration destructive n'est prévu pour cette livraison. Gardez néanmoins une sauvegarde vérifiée avant toute mise à jour.

## Retour arrière
Arrêtez la tâche, restaurez les anciens fichiers `dist`, manifestes et script depuis votre sauvegarde, puis redémarrez et contrôlez `/api/health`. Ne restaurez pas la base SQLite sauf si une corruption est avérée et après analyse.
