param(
  [int]$Port = 3000,
  [string]$BindHost = "127.0.0.1",
  [string]$TrustProxy = "loopback",
  [string]$DataDir = "C:\RevetementData",
  [string]$AllowedOrigins = "",
  [switch]$AllowLanHttp
)

$ErrorActionPreference = "Stop"

# 1. Verify Node.js 22+
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  throw "Node.js 22 LTS est requis. Installez-le depuis https://nodejs.org puis relancez ce script."
}
$nodeVersion = (& node -v).Trim()
Write-Host "Node.js detecte : $nodeVersion"
if (-not ($nodeVersion -match '^v(2[2-9]|[3-9]\d)\.')) {
  Write-Warning "Node.js 22+ est recommande (node:sqlite integre). Version actuelle : $nodeVersion"
}

# 2. Prepare persistent storage folders
$AppRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$BackupsDir = Join-Path $DataDir "backups"
$UploadsDir = Join-Path $DataDir "uploads"
$LogsDir = Join-Path $DataDir "logs"
New-Item -ItemType Directory -Force -Path $DataDir, $BackupsDir, $UploadsDir, $LogsDir | Out-Null

# 3. Install dependencies and compile production bundle
# Use a pinned npm 10 release: npm 11.20.0 has a known npm-ci regression
# with lockfiles containing optional dependencies for other platforms.
# Invoke .cmd shims explicitly so restricted PowerShell policies do not block scripts.
Set-Location $AppRoot
$npxCmd = Get-Command npx.cmd -ErrorAction SilentlyContinue
if (-not $npxCmd) {
  throw "npx.cmd est introuvable. Reinstallez Node.js (incluant npm) puis relancez ce script."
}
& $npxCmd.Source --yes npm@10.9.9 ci
if ($LASTEXITCODE -ne 0) { throw "Echec npm ci avec npm 10.9.9" }
& $npxCmd.Source --yes npm@10.9.9 run build
if ($LASTEXITCODE -ne 0) { throw "Echec npm run build avec npm 10.9.9" }

# 4. Resolve safe bind/trust defaults
if ($AllowLanHttp) {
  $BindHost = "0.0.0.0"
  $TrustProxy = "false"
  Write-Warning "Mode LAN HTTP active (-AllowLanHttp) : ne jamais exposer le port $Port sur Internet."
}

# 5. Generate production .env if absent (never echo secrets)
$EnvPath = Join-Path $AppRoot ".env"
if (-not (Test-Path $EnvPath)) {
  $bytes = New-Object byte[] 32
  $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  $sessionSecret = [BitConverter]::ToString($bytes).Replace("-", "").ToLowerInvariant()

  @(
    "NODE_ENV=production"
    "REVETEMENT_HOST=$BindHost"
    "REVETEMENT_PORT=$Port"
    "REVETEMENT_TRUST_PROXY=$TrustProxy"
    "REVETEMENT_COOKIE_SAMESITE=lax"
    "REVETEMENT_DATA_DIR=$DataDir"
    "REVETEMENT_SESSION_SECRET=$sessionSecret"
    "REVETEMENT_ALLOWED_ORIGINS=$AllowedOrigins"
    "SUPABASE_URL="
    "SUPABASE_ANON_KEY="
    "SUPABASE_SERVICE_ROLE_KEY="
    "SUPABASE_STORAGE_BUCKET=revetement-documents"
  ) | Set-Content -Path $EnvPath -Encoding UTF8
  Write-Host "Fichier .env genere dans $EnvPath (secret de session cree sans affichage)."
} else {
  Write-Host "Fichier .env existant conserve. Verifiez REVETEMENT_HOST, REVETEMENT_TRUST_PROXY et REVETEMENT_ALLOWED_ORIGINS."
}

# 6. Windows Firewall rule
# In recommended HTTPS mode (behind Caddy), port 3000 stays loopback-only (NOT opened in firewall).
if ($AllowLanHttp) {
  $RuleName = "REVETEMENT ERP Server LAN (TCP $Port)"
  if (-not (Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private | Out-Null
    Write-Host "Regle pare-feu LAN privee creee pour TCP $Port."
  }
} else {
  Write-Host "Mode securise loopback : le port Node $Port n'est PAS expose dans le pare-feu."
  Write-Host "Apres configuration de Caddy et du certificat HTTPS, ouvrez uniquement TCP 443 (et 80 si ACME HTTP-01)."
}

# 7. Register Windows Scheduled Task for automatic startup & restart on failure
$StartScript = Join-Path $PSScriptRoot "start-server.ps1"
$TaskName = "RevetementERPServer"
$Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$StartScript`"" -WorkingDirectory $AppRoot
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0)
$Principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "Installation terminee. Verification locale : http://127.0.0.1:$Port/api/health"
