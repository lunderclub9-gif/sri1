[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$AppRoot,
    [string]$TaskName = "RevetementERPServer",
    [string]$DataDirectory,
    [int]$HealthTimeoutSeconds = 75
)
$ErrorActionPreference = "Stop"
$AppRoot = (Resolve-Path -LiteralPath $AppRoot).Path
$PayloadRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$payloadPackagePath = Join-Path $PayloadRoot "package.json"
if (-not (Test-Path -LiteralPath $payloadPackagePath -PathType Leaf)) { throw "package.json du paquet de mise à jour introuvable." }
$payloadManifest = Get-Content -LiteralPath $payloadPackagePath -Raw | ConvertFrom-Json
$payloadVersion = [string]$payloadManifest.version
if ($payloadVersion -notmatch "^\d+\.\d+\.\d+$") { throw "Version du paquet invalide : $payloadVersion" }
foreach ($relative in @("dist\server.mjs", "dist\index.html", "package.json", "package-lock.json", "deploy\windows\start-server.ps1")) {
    if (-not (Test-Path -LiteralPath (Join-Path $PayloadRoot $relative) -PathType Leaf)) { throw "Fichier de mise à jour manquant : $relative" }
}
$envFile = Join-Path $AppRoot ".env"
$envValues = @{}
if (Test-Path -LiteralPath $envFile) {
    foreach ($line in Get-Content -LiteralPath $envFile) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
            $value = $Matches[2].Trim()
            if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) { $value = $value.Substring(1, $value.Length - 2) }
            $envValues[$Matches[1]] = $value
        }
    }
}
if ([string]::IsNullOrWhiteSpace($DataDirectory)) {
    $configuredData = [string]$envValues["REVETEMENT_DATA_DIR"]
    if ([string]::IsNullOrWhiteSpace($configuredData)) { $DataDirectory = Join-Path $AppRoot "data" }
    elseif ([System.IO.Path]::IsPathRooted($configuredData)) { $DataDirectory = $configuredData }
    else { $DataDirectory = Join-Path $AppRoot $configuredData }
}
if (-not (Test-Path -LiteralPath $DataDirectory -PathType Container)) { throw "Dossier de données introuvable : $DataDirectory. Aucun fichier n'a été modifié." }
$DataDirectory = (Resolve-Path -LiteralPath $DataDirectory).Path
$port = 3000
if ($envValues.ContainsKey("REVETEMENT_PORT") -and $envValues["REVETEMENT_PORT"] -match '^\d{1,5}$') { $port = [int]$envValues["REVETEMENT_PORT"] }
if ($port -lt 1 -or $port -gt 65535) { throw "REVETEMENT_PORT invalide dans .env." }
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $task) { throw "Tâche planifiée '$TaskName' introuvable. Aucun fichier n'a été modifié." }
$backupRoot = Join-Path $env:USERPROFILE ("REVETEMENT-BACKUPS\server-update-$payloadVersion-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
$appBackup = Join-Path $backupRoot "application"
$dataBackup = Join-Path $backupRoot "data"
New-Item -ItemType Directory -Force -Path $appBackup, $dataBackup | Out-Null
function Test-LocalPort {
    param([int]$PortNumber)
    $client = $null
    try {
        $client = [System.Net.Sockets.TcpClient]::new()
        $async = $client.BeginConnect("127.0.0.1", $PortNumber, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(500)) { return $false }
        $client.EndConnect($async); return $true
    } catch { return $false }
    finally { if ($client) { $client.Dispose() } }
}
function Copy-IfPresent {
    param([string]$Source, [string]$Destination)
    if (Test-Path -LiteralPath $Source) {
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Destination) | Out-Null
        Copy-Item -LiteralPath $Source -Destination $Destination -Recurse -Force
    }
}
$taskStopped = $false
$distSwapped = $false
$oldDist = Join-Path $AppRoot "dist.__before_$payloadVersion"
$newDist = Join-Path $AppRoot "dist.__new_$payloadVersion"
try {
    Write-Host "Arrêt de la tâche serveur '$TaskName'..."
    if ((Get-ScheduledTask -TaskName $TaskName).State -eq "Running") { Stop-ScheduledTask -TaskName $TaskName }
    $taskStopped = $true
    $deadline = (Get-Date).AddSeconds(35)
    while ((Test-LocalPort -PortNumber $port) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    if (Test-LocalPort -PortNumber $port) { throw "Le port $port est toujours occupé. Mise à jour interrompue." }
    Write-Host "Sauvegarde des fichiers applicatifs..."
    Copy-IfPresent (Join-Path $AppRoot "dist") (Join-Path $appBackup "dist")
    Copy-IfPresent (Join-Path $AppRoot "package.json") (Join-Path $appBackup "package.json")
    Copy-IfPresent (Join-Path $AppRoot "package-lock.json") (Join-Path $appBackup "package-lock.json")
    Copy-IfPresent (Join-Path $AppRoot "deploy\windows\start-server.ps1") (Join-Path $appBackup "deploy\windows\start-server.ps1")
    if (Test-Path -LiteralPath $envFile) { Copy-Item -LiteralPath $envFile -Destination (Join-Path $appBackup ".env") -Force }
    Write-Host "Sauvegarde du dossier de données : $DataDirectory"
    & robocopy $DataDirectory $dataBackup /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /XJ /NFL /NDL /NP
    $copyCode = $LASTEXITCODE
    if ($copyCode -ge 8) { throw "Échec de la sauvegarde des données (robocopy code $copyCode)." }
    if (Test-Path -LiteralPath $newDist) { Remove-Item -LiteralPath $newDist -Recurse -Force }
    Copy-Item -LiteralPath (Join-Path $PayloadRoot "dist") -Destination $newDist -Recurse
    if (-not (Test-Path -LiteralPath (Join-Path $newDist "server.mjs")) -or -not (Test-Path -LiteralPath (Join-Path $newDist "index.html"))) { throw "Le nouveau bundle dist est incomplet." }
    if (Test-Path -LiteralPath $oldDist) { Remove-Item -LiteralPath $oldDist -Recurse -Force }
    if (Test-Path -LiteralPath (Join-Path $AppRoot "dist")) { Move-Item -LiteralPath (Join-Path $AppRoot "dist") -Destination $oldDist }
    Move-Item -LiteralPath $newDist -Destination (Join-Path $AppRoot "dist")
    $distSwapped = $true
    Copy-Item -LiteralPath (Join-Path $PayloadRoot "package.json") -Destination (Join-Path $AppRoot "package.json") -Force
    Copy-Item -LiteralPath (Join-Path $PayloadRoot "package-lock.json") -Destination (Join-Path $AppRoot "package-lock.json") -Force
    $targetStart = Join-Path $AppRoot "deploy\windows\start-server.ps1"
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $targetStart) | Out-Null
    Copy-Item -LiteralPath (Join-Path $PayloadRoot "deploy\windows\start-server.ps1") -Destination $targetStart -Force
    Write-Host "Redémarrage du serveur..."
    Start-ScheduledTask -TaskName $TaskName
    $healthUri = "http://127.0.0.1:$port/api/health"
    $healthy = $false
    $healthDeadline = (Get-Date).AddSeconds($HealthTimeoutSeconds)
    while ((Get-Date) -lt $healthDeadline) {
        try {
            $response = Invoke-WebRequest -Uri $healthUri -UseBasicParsing -TimeoutSec 4
            if ($response.StatusCode -eq 200) { $healthy = $true; break }
        } catch { Start-Sleep -Seconds 3 }
    }
    if (-not $healthy) { throw "Le contrôle de santé n'a pas répondu 200 sur $healthUri." }
    if (Test-Path -LiteralPath $oldDist) { Remove-Item -LiteralPath $oldDist -Recurse -Force }
    Write-Host ""
    Write-Host "Mise à jour serveur $payloadVersion terminée."
    Write-Host "Sauvegarde application + données : $backupRoot"
    Write-Host "Contrôle local : $healthUri (HTTP 200)"
    Write-Host "Le dossier .env et les données d'entreprise ont été conservés."
} catch {
    Write-Error $_
    if ($taskStopped) {
        try { if ((Get-ScheduledTask -TaskName $TaskName).State -eq "Running") { Stop-ScheduledTask -TaskName $TaskName } } catch { }
    }
    if ($distSwapped) {
        try {
            $currentDist = Join-Path $AppRoot "dist"
            if (Test-Path -LiteralPath $currentDist) { Remove-Item -LiteralPath $currentDist -Recurse -Force }
            if (Test-Path -LiteralPath $oldDist) { Move-Item -LiteralPath $oldDist -Destination $currentDist }
        } catch { Write-Warning "Restauration automatique du bundle impossible; sauvegarde disponible dans $backupRoot" }
    }
    foreach ($name in @("package.json", "package-lock.json", "deploy\windows\start-server.ps1", ".env")) {
        $saved = Join-Path $appBackup $name
        if (Test-Path -LiteralPath $saved) {
            $destination = Join-Path $AppRoot $name
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
            Copy-Item -LiteralPath $saved -Destination $destination -Force
        }
    }
    if ($taskStopped) { try { Start-ScheduledTask -TaskName $TaskName } catch { Write-Warning "Impossible de redémarrer la tâche. Vérifiez le dossier $backupRoot" } }
    throw "Mise à jour annulée ou restaurée. Sauvegarde conservée : $backupRoot"
} finally {
    if (Test-Path -LiteralPath $newDist) { Remove-Item -LiteralPath $newDist -Recurse -Force -ErrorAction SilentlyContinue }
}
