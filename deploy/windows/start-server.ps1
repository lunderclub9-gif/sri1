param(
  [int]$RestartDelaySeconds = 5
)

$ErrorActionPreference = "Stop"
$AppRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $AppRoot

# Single-instance guard: one launcher at a time means one Node server instance.
$mutex = $null
$ownsMutex = $false
foreach ($mutexName in @("Global\RevetementERPServerLauncher", "Local\RevetementERPServerLauncher")) {
  try {
    $mutex = New-Object System.Threading.Mutex($false, $mutexName)
    try {
      $ownsMutex = $mutex.WaitOne(0)
    } catch [System.Threading.AbandonedMutexException] {
      $ownsMutex = $true
    }
    break
  } catch {
    $mutex = $null
    $ownsMutex = $false
  }
}
if ($mutex -and -not $ownsMutex) {
  Write-Output "[$(Get-Date -Format s)] Another RevetementERPServer launcher is already running. Exiting."
  exit 0
}

try {
  # Load .env variables into current process without printing values.
  $EnvPath = Join-Path $AppRoot ".env"
  if (Test-Path $EnvPath) {
    Get-Content $EnvPath | ForEach-Object {
      $line = $_.Trim()
      if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
        $parts = $line -split "=", 2
        $name = $parts[0].Trim()
        $value = $parts[1].Trim()
        if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
          $value = $value.Substring(1, $value.Length - 2)
        }
        [System.Environment]::SetEnvironmentVariable($name, $value, "Process")
      }
    }
  }

  $env:NODE_ENV = "production"
  $DataDir = if ($env:REVETEMENT_DATA_DIR) { $env:REVETEMENT_DATA_DIR } else { Join-Path $AppRoot "data" }
  $ListenHost = if ($env:REVETEMENT_HOST) { $env:REVETEMENT_HOST } else { "127.0.0.1" }
  $ListenPort = if ($env:REVETEMENT_PORT) { [int]$env:REVETEMENT_PORT } else { 3000 }
  $LogsDir = Join-Path $DataDir "logs"
  New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
  $LogFile = Join-Path $LogsDir "server.log"

  # Keep log growth bounded on low-disk machines (one previous generation).
  if ((Test-Path $LogFile) -and ((Get-Item $LogFile).Length -gt 5MB)) {
    $oldLog = "$LogFile.1"
    Remove-Item -Path $oldLog -Force -ErrorAction SilentlyContinue
    Move-Item -Path $LogFile -Destination $oldLog -Force
  }

  $BundlePath = Join-Path $AppRoot "dist\server.mjs"
  if (-not (Test-Path $BundlePath)) {
    throw "Bundle manquant ($BundlePath). Lancez npm run build d'abord."
  }

  $NodeExe = $null
  $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($nodeCmd) {
    $NodeExe = $nodeCmd.Source
  } elseif (Test-Path "C:\Program Files\nodejs\node.exe") {
    $NodeExe = "C:\Program Files\nodejs\node.exe"
  }
  if (-not $NodeExe) {
    throw "node.exe introuvable (PATH ni C:\Program Files\nodejs\node.exe)."
  }

  function Test-LocalPortOpen {
    param([string]$TargetHost, [int]$Port)
    $client = $null
    try {
      $client = New-Object System.Net.Sockets.TcpClient
      $iar = $client.BeginConnect($TargetHost, $Port, $null, $null)
      if ($iar.AsyncWaitHandle.WaitOne(500)) {
        $client.EndConnect($iar)
        return $true
      }
      return $false
    } catch {
      return $false
    } finally {
      if ($client) { $client.Close() }
    }
  }

  function Write-ServerLog {
    param([string]$Message)
    Add-Content -Path $LogFile -Value "[$((Get-Date).ToString('s'))] $Message"
  }

  $baseDelay = [Math]::Max(1, $RestartDelaySeconds)
  $delay = $baseDelay

  Write-ServerLog "Server launcher started (node=$NodeExe, bundle=$BundlePath, data=$DataDir)."

  # Lightweight continuous restart loop (minimal RAM footprint on Windows 11 4 GB).
  while ($true) {
    if (Test-LocalPortOpen -TargetHost $ListenHost -Port $ListenPort) {
      Write-ServerLog "Port $ListenHost`:$ListenPort already in use; not starting another Node instance. Waiting."
      Start-Sleep -Seconds 10
      continue
    }

    Write-ServerLog "Starting REVETEMENT ERP (node dist/server.mjs)."
    $runStart = Get-Date
    & $NodeExe $BundlePath *>> $LogFile
    $code = $LASTEXITCODE
    $runSeconds = [int]((Get-Date) - $runStart).TotalSeconds

    Write-ServerLog "Server stopped (code $code) after ${runSeconds}s. Restarting in ${delay}s..."
    Start-Sleep -Seconds $delay
    if ($runSeconds -lt 30) {
      $delay = [Math]::Min(60, $delay * 2)
    } else {
      $delay = $baseDelay
    }
  }
}
finally {
  if ($mutex -and $ownsMutex) {
    try { $mutex.ReleaseMutex() } catch { }
    try { $mutex.Dispose() } catch { }
  }
}
