[CmdletBinding()]
param(
  [switch]$NoBrowser,
  [switch]$ForceRebuild
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$runtimeDir = Join-Path $repoRoot '.readwell-desktop'
New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null

$apiDir = Join-Path $repoRoot 'artifacts\api-server'
$apiDist = Join-Path $apiDir 'dist\index.mjs'
$webDistIndex = Join-Path $repoRoot 'artifacts\readwell\dist\index.html'
$webServeScript = Join-Path $PSScriptRoot 'serve-web.mjs'

$apiPidFile = Join-Path $runtimeDir 'api-server.pid'
$webPidFile = Join-Path $runtimeDir 'web-server.pid'
$apiOutLog = Join-Path $runtimeDir 'api-server.log'
$apiErrLog = Join-Path $runtimeDir 'api-server.err.log'
$webOutLog = Join-Path $runtimeDir 'web-server.log'
$webErrLog = Join-Path $runtimeDir 'web-server.err.log'

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }
if (-not (Test-Path $nodeExe)) {
  $msg = "Node.js was not found on PATH or at $nodeExe."
  if (-not $NoBrowser) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($msg, 'ReadWell Desktop Error', 'OK', 'Error') | Out-Null
  }
  throw $msg
}

function Test-HttpOk {
  param([string]$Url)
  try {
    $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    return ($resp.StatusCode -eq 200)
  } catch {
    return $false
  }
}

if ($ForceRebuild -or (-not (Test-Path $apiDist)) -or (-not (Test-Path $webDistIndex))) {
  & (Join-Path $PSScriptRoot 'build-desktop.ps1')
  if ($LASTEXITCODE -ne 0) {
    throw "Desktop build failed with exit code $LASTEXITCODE"
  }
}

$prevPort = $env:PORT
try {
  if (-not (Test-HttpOk 'http://127.0.0.1:3000/api/healthz')) {
    $env:PORT = '3000'
    $apiProc = Start-Process `
      -FilePath $nodeExe `
      -ArgumentList @('--env-file-if-exists=.env', '--enable-source-maps', './dist/index.mjs') `
      -WorkingDirectory $apiDir `
      -WindowStyle Hidden `
      -RedirectStandardOutput $apiOutLog `
      -RedirectStandardError $apiErrLog `
      -PassThru
    Set-Content -Path $apiPidFile -Value $apiProc.Id -Encoding Ascii
  }

  if (-not (Test-HttpOk 'http://127.0.0.1:8081/__readwell_desktop_health')) {
    $env:PORT = '8081'
    $webProc = Start-Process `
      -FilePath $nodeExe `
      -ArgumentList @("""$webServeScript""", '--port', '8081') `
      -WorkingDirectory $repoRoot `
      -WindowStyle Hidden `
      -RedirectStandardOutput $webOutLog `
      -RedirectStandardError $webErrLog `
      -PassThru
    Set-Content -Path $webPidFile -Value $webProc.Id -Encoding Ascii
  }
} finally {
  if ($null -eq $prevPort) {
    Remove-Item Env:PORT -ErrorAction SilentlyContinue
  } else {
    $env:PORT = $prevPort
  }
}

$apiReady = $false
$webReady = $false
$deadline = [DateTime]::UtcNow.AddSeconds(20)
while ([DateTime]::UtcNow -lt $deadline) {
  if (-not $apiReady) { $apiReady = Test-HttpOk 'http://127.0.0.1:3000/api/healthz' }
  if (-not $webReady) { $webReady = Test-HttpOk 'http://127.0.0.1:8081/__readwell_desktop_health' }
  if ($apiReady -and $webReady) { break }
  Start-Sleep -Milliseconds 250
}

if (-not ($apiReady -and $webReady)) {
  $errMessage = "ReadWell failed to start cleanly (apiReady=$apiReady, webReady=$webReady). Check logs in $runtimeDir."
  Write-Error $errMessage
  if (-not $NoBrowser) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($errMessage, 'ReadWell Desktop Error', 'OK', 'Error') | Out-Null
  }
  exit 1
}

if ($NoBrowser) {
  Write-Output 'ReadWell servers are running (API http://localhost:3000, Web http://localhost:8081).'
  exit 0
}

$browserCandidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
)
$appBrowser = $browserCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if ($appBrowser) {
  Start-Process -FilePath $appBrowser -ArgumentList '--app=http://localhost:8081'
} else {
  Start-Process 'http://localhost:8081'
}
