$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$apiDist = Join-Path $repoRoot 'artifacts\api-server\dist\index.mjs'
$webDistIndex = Join-Path $repoRoot 'artifacts\readwell\dist\index.html'

$pnpmCmd = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
$pnpmCandidates = @(
  $(if ($pnpmCmd) { $pnpmCmd.Source } else { $null }),
  (Join-Path $env:APPDATA 'npm\pnpm.cmd'),
  (Join-Path $env:LOCALAPPDATA 'pnpm\pnpm.cmd')
)
$pnpmExe = $pnpmCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $pnpmExe) {
  throw 'pnpm.cmd was not found on PATH or in %APPDATA%\npm / %LOCALAPPDATA%\pnpm.'
}

$prevApiUrl = $env:EXPO_PUBLIC_API_URL
$prevTelemetry = $env:EXPO_NO_TELEMETRY
$prevCi = $env:CI

Push-Location $repoRoot
try {
  Write-Host '[1/2] Building @workspace/api-server...'
  & $pnpmExe --filter @workspace/api-server run build
  if ($LASTEXITCODE -ne 0) {
    throw "API server build failed with exit code $LASTEXITCODE"
  }
  if (-not (Test-Path $apiDist)) {
    throw "Expected API build output missing: $apiDist"
  }

  Write-Host '[2/2] Exporting @workspace/readwell static web bundle...'
  $env:EXPO_PUBLIC_API_URL = 'http://localhost:3000'
  $env:EXPO_NO_TELEMETRY = '1'
  $env:CI = '1'

  & $pnpmExe --filter @workspace/readwell exec expo export --platform web --output-dir dist --clear
  if ($LASTEXITCODE -ne 0) {
    throw "ReadWell web export failed with exit code $LASTEXITCODE"
  }
  if (-not (Test-Path $webDistIndex)) {
    throw "Expected ReadWell web export missing: $webDistIndex"
  }

  $apiSizeKb = [Math]::Round((Get-Item $apiDist).Length / 1KB, 1)
  $webFiles = (Get-ChildItem (Split-Path -Parent $webDistIndex) -Recurse -File).Count
  Write-Host "ReadWell desktop build complete:"
  Write-Host "  API bundle : $apiDist ($apiSizeKb KB)"
  Write-Host "  Web bundle : $webDistIndex ($webFiles total files)"
} finally {
  if ($null -eq $prevApiUrl) { Remove-Item Env:EXPO_PUBLIC_API_URL -ErrorAction SilentlyContinue } else { $env:EXPO_PUBLIC_API_URL = $prevApiUrl }
  if ($null -eq $prevTelemetry) { Remove-Item Env:EXPO_NO_TELEMETRY -ErrorAction SilentlyContinue } else { $env:EXPO_NO_TELEMETRY = $prevTelemetry }
  if ($null -eq $prevCi) { Remove-Item Env:CI -ErrorAction SilentlyContinue } else { $env:CI = $prevCi }
  Pop-Location
}
