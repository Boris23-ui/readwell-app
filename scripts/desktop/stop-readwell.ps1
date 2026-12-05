$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$runtimeDir = Join-Path $repoRoot '.readwell-desktop'
$stoppedPids = New-Object System.Collections.Generic.List[int]

foreach ($pidFileName in @('api-server.pid', 'web-server.pid')) {
  $pidFile = Join-Path $runtimeDir $pidFileName
  if (Test-Path $pidFile) {
    $raw = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    $parsedPid = 0
    if ($raw -and [int]::TryParse($raw.Trim(), [ref]$parsedPid) -and $parsedPid -gt 0) {
      $proc = Get-Process -Id $parsedPid -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq 'node' }
      if ($proc) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        $stoppedPids.Add($proc.Id)
      }
    }
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
  }
}

# Also catch any ReadWell node server processes from this repo that may have been started without PID files
$escapedRoot = [regex]::Escape($repoRoot)
$strayNodes = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $cmdLine = $_.CommandLine
  $cmdLine -and ($cmdLine -match $escapedRoot -or $cmdLine -match 'dist[\\/]index\.mjs') -and
  ($cmdLine -match 'serve-web\.mjs' -or $cmdLine -match 'artifacts[\\/]api-server' -or $cmdLine -match '\./dist/index\.mjs')
}
foreach ($p in $strayNodes) {
  if (-not $stoppedPids.Contains([int]$p.ProcessId)) {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    $stoppedPids.Add([int]$p.ProcessId)
  }
}

if ($stoppedPids.Count -gt 0) {
  Write-Output ("Stopped ReadWell node server PIDs: " + ($stoppedPids -join ', '))
} else {
  Write-Output 'No running ReadWell desktop servers found.'
}
