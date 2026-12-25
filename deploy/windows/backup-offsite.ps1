param(
  [string]$SourceDir = "C:\RevetementData\backups",
  [Parameter(Mandatory = $true)]
  [string]$DestinationDir,
  [int]$RetentionDays = 30
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $SourceDir)) {
  throw "Repertoire source introuvable : $SourceDir"
}

New-Item -ItemType Directory -Force -Path $DestinationDir | Out-Null

# Mirror backups (SQLite files + mirrored .files/ folders + SHA-256 manifests)
robocopy $SourceDir $DestinationDir /E /R:2 /W:3 /NP /NFL /NDL | Out-Null
if ($LASTEXITCODE -ge 8) {
  throw "Erreur robocopy (code $LASTEXITCODE)"
}

# Prune old archived snapshots on destination only
$cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -Path $DestinationDir -File -Filter "*.sqlite" | Where-Object { $_.LastWriteTime -lt $cutoff } | ForEach-Object {
  $base = $_.FullName
  Remove-Item -Force -ErrorAction SilentlyContinue $base, "$base.manifest.json"
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$base.files"
}

Write-Host "Sauvegarde hors site terminee vers $DestinationDir (retention $RetentionDays jours)."
