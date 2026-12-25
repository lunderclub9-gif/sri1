# REVÊTEMENT ERP v1.2.4 — Mise à jour du serveur Windows

## À quoi sert ce paquet ?

`Revetement-Server-1.2.4.zip` contient le bundle de production précompilé du serveur Express et de l'interface web, les manifestes npm et le script Windows de démarrage.

**Ce paquet est destiné au PC qui héberge le serveur central.** Le programme Windows Tauri et l'APK Android ne remplacent pas le serveur. Pour utiliser les nouvelles fonctions Finance, Dashboard et Chantier, mettez d'abord le serveur à jour.

Le paquet ne contient volontairement pas :
- le fichier `.env` ;
- la base SQLite ;
- les dossiers `uploads`, `backups` ou `logs` ;
- `node_modules` ;
- des mots de passe, jetons zrok, clés de signature ou keystores.

## 1. Précautions avant la mise à jour

1. Connectez-vous au PC serveur Windows.
2. Identifiez le dossier réellement utilisé par la tâche planifiée `RevetementERPServer`. Ne supposez pas qu'il s'agit de `C:\REVETEMENT-Server` ou d'un autre chemin.
3. Dans PowerShell administrateur, affichez uniquement l'action de la tâche pour retrouver le chemin du script ; ne partagez pas le contenu de `.env` :

```powershell
(Get-ScheduledTask -TaskName "RevetementERPServer").Actions |
  Format-List Execute, Arguments, WorkingDirectory
```

4. Faites une sauvegarde complète de la base SQLite **et** des fichiers téléversés en suivant `docs/BACKUP_RESTORE.md` et vérifiez son intégrité.
5. Notez le chemin de données réel (`REVETEMENT_DATA_DIR`). Il doit rester inchangé.

Ne désinstallez pas le serveur, ne supprimez pas le dossier de données et ne remplacez jamais la base SQLite.

## 2. Arrêter temporairement le serveur

Dans PowerShell administrateur :

```powershell
Stop-ScheduledTask -TaskName "RevetementERPServer"
```

Vérifiez que l'API locale ne répond plus avant de remplacer le bundle :

```powershell
try {
  Invoke-RestMethod "http://127.0.0.1:3000/api/health" -TimeoutSec 3
  throw "Le serveur répond encore. N'écrasez pas dist tant que le processus n'est pas arrêté."
} catch {
  if ($_.Exception.Message -like "Le serveur répond encore*") { throw }
}
```

Si le processus Node continue, identifiez-le par son chemin de commande avant toute action. Ne terminez jamais un processus Node sans avoir confirmé qu'il appartient à REVÊTEMENT.

## 3. Extraire et appliquer le bundle

1. Téléchargez `Revetement-Server-1.2.4.zip`.
2. Vérifiez son SHA-256 avec le manifeste `SHA256SUMS.txt` publié dans la même release.
3. Extrayez le ZIP dans un dossier temporaire, par exemple `C:\Temp\Revetement-Server-1.2.4`.
4. Le dossier extrait contient `revetement-server-update\dist`, `package.json`, `package-lock.json` et `deploy\windows\start-server.ps1`.
5. Copiez le contenu du dossier `dist` vers le dossier `dist` existant de l'installation serveur.
6. Remplacez également `package.json`, `package-lock.json` et `deploy\windows\start-server.ps1` avec leurs versions du paquet.

Exemple à adapter au chemin réel identifié à l'étape 1 :

```powershell
$ServerRoot = "C:\CHEMIN_REEL_DU_SERVEUR"
$BundleRoot = "C:\Temp\Revetement-Server-1.2.4\revetement-server-update"

New-Item -ItemType Directory -Force -Path (Join-Path $ServerRoot "dist") | Out-Null
Copy-Item (Join-Path $BundleRoot "dist\*") (Join-Path $ServerRoot "dist") -Recurse -Force
Copy-Item (Join-Path $BundleRoot "package.json") (Join-Path $ServerRoot "package.json") -Force
Copy-Item (Join-Path $BundleRoot "package-lock.json") (Join-Path $ServerRoot "package-lock.json") -Force
New-Item -ItemType Directory -Force -Path (Join-Path $ServerRoot "deploy\windows") | Out-Null
Copy-Item (Join-Path $BundleRoot "deploy\windows\start-server.ps1") (Join-Path $ServerRoot "deploy\windows\start-server.ps1") -Force
```

**Ne copiez pas** un fichier `.env` depuis le paquet (il n'y en a pas) et ne modifiez pas le dossier de données. Aucune dépendance npm n'a été ajoutée pour cette version ; le dossier `node_modules` existant n'est donc pas remplacé par le paquet.

## 4. Redémarrer et vérifier

```powershell
Start-ScheduledTask -TaskName "RevetementERPServer"
Start-Sleep -Seconds 5
Invoke-RestMethod "http://127.0.0.1:3000/api/health"
Get-ScheduledTask -TaskName "RevetementERPServer" |
  Select-Object TaskName, State
```

Vérifiez ensuite l'URL publique du serveur si zrok est utilisé :

```powershell
Invoke-WebRequest "https://revetement-dz.shares.zrok.io/api/health" -UseBasicParsing -TimeoutSec 20
```

Testez aussi depuis un téléphone en données mobiles. Le tunnel zrok est indépendant du processus Node.js et doit rester actif.

## 5. Migration SQLite incluse

Au premier démarrage, le code serveur ajoute de façon additive la colonne nullable `stock_movements.unit_cost_minor` si elle n'existe pas. Cette migration :
- ne supprime aucune colonne ni ligne ;
- ne réinitialise pas la base ;
- enregistre le coût unitaire au moment des nouveaux mouvements de stock ;
- laisse les anciens mouvements sans instantané en valeur `NULL`.

Les coûts des anciens mouvements sans instantané restent des estimations basées sur le prix actuel du produit et sont signalés comme tels dans la rentabilité du chantier. Ils ne peuvent pas être reconstruits comme prix historiques certains.

## 6. Retour arrière

En cas de problème :
1. Arrêtez la tâche `RevetementERPServer`.
2. Restaurez le dossier `dist` sauvegardé avant la mise à jour et les fichiers de lancement/manifestes sauvegardés.
3. Redémarrez la tâche et vérifiez `/api/health`.
4. Ne restaurez la base SQLite que si une corruption réelle est confirmée et après analyse ; la mise à jour normale ne nécessite pas de restauration de données.

Conservez la sauvegarde jusqu'à ce que les connexions Windows et Android ainsi que les principales opérations métier aient été validées.

## 7. Après le serveur

Une fois le serveur central vérifié :
- installez `Revetement-Setup-1.2.4.exe` sur Windows ;
- mettez à jour l'application existante avec `Revetement-Android-1.2.4.apk` sans la désinstaller ;
- connectez les deux clients au même serveur central ;
- testez Devis, conversion en chantier, dépenses, Dashboard et synchronisation.

Le serveur doit être mis à jour avant les clients pour que leurs nouvelles fonctions disposent des routes API correspondantes.
