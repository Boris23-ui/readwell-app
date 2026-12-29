[CmdletBinding()]
param(
  [switch]$CheckOnly,
  [switch]$Apply,
  [switch]$ConfigureFirewall
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$readwellDir = Join-Path $repoRoot 'artifacts\readwell'
$androidDir = Join-Path $readwellDir 'android'

if (-not $Apply) {
  $CheckOnly = $true
}

function Test-IsAdmin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Update-UserPathEntry {
  param([string]$Entry)
  if (-not (Test-Path $Entry)) { return $false }
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  $parts = @()
  if ($current) {
    $parts = $current.Split(';') | Where-Object { $_ -and $_.Trim() -ne '' }
  }
  if ($parts -contains $Entry) {
    return $false
  }
  $newPath = ($parts + $Entry) -join ';'
  [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
  if ($env:PATH -notlike "*$Entry*") {
    $env:PATH = "$Entry;$env:PATH"
  }
  return $true
}

function Resolve-NodeExe {
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd -and ($cmd.Source -notmatch '\.gemini\\antigravity\\brain')) {
    return $cmd.Source
  }
  $candidates = @(
    'C:\Program Files\nodejs\node.exe',
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c)) { return $c }
  }
  return $null
}

$isAdmin = Test-IsAdmin
Write-Host "=== ReadWell (Lire) Windows Mobile Host Setup ==="
Write-Host ("Mode: {0} | Administrator: {1}" -f $(if ($Apply) { 'APPLY' } else { 'CHECK ONLY (dry run)' }), $isAdmin)

if ($Apply -and -not $isAdmin) {
  Write-Warning 'Not running as Administrator. System-level steps (LongPathsEnabled, HypervisorPlatform, Firewall) will be skipped; re-run PowerShell as Administrator to apply them.'
}

# 1. Windows Long Paths (prevents RN 0.81 CMake/Ninja 260-char path failures)
$lpRegPath = 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem'
$lpCurrent = (Get-ItemProperty -Path $lpRegPath -Name LongPathsEnabled -ErrorAction SilentlyContinue).LongPathsEnabled
if ($lpCurrent -eq 1) {
  Write-Host '[OK]      Windows LongPathsEnabled is already 1.'
} elseif ($Apply -and $isAdmin) {
  Set-ItemProperty -Path $lpRegPath -Name LongPathsEnabled -Value 1 -Type DWord
  Write-Host '[APPLIED] Enabled Windows LongPathsEnabled=1.'
} else {
  Write-Host "[PENDING] Windows LongPathsEnabled is $lpCurrent (would set to 1 with -Apply as Admin)."
}

# 2. BIOS Virtualization & Windows Hypervisor Platform (AMD WHPX Android Emulator)
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem
$isAmd = ($cpu.Name -match 'AMD|Ryzen')
if ($cpu.VirtualizationFirmwareEnabled) {
  Write-Host '[OK]      BIOS hardware virtualization is enabled.'
} else {
  $hint = if ($isAmd) { 'SVM Mode' } else { 'Intel VT-x' }
  Write-Host "[ACTION]  BIOS hardware virtualization is OFF. After installing RAM, reboot into BIOS/UEFI and enable $hint."
}

if ($cs.HypervisorPresent) {
  Write-Host '[OK]      Windows Hypervisor is already active.'
} elseif ($Apply -and $isAdmin) {
  Write-Host '[APPLY]   Enabling HypervisorPlatform and VirtualMachinePlatform (-NoRestart)...'
  Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart | Out-Null
  Enable-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform -All -NoRestart | Out-Null
  Write-Host '[APPLIED] Windows Hypervisor Platform & Virtual Machine Platform enabled. Reboot required to activate.'
} else {
  Write-Host '[PENDING] Windows Hypervisor is inactive (would enable HypervisorPlatform & VirtualMachinePlatform with -Apply as Admin).'
}

# 3. Standalone Node.js LTS & pnpm via Corepack
$nodeExe = Resolve-NodeExe
if ($nodeExe) {
  $nodeVer = & $nodeExe -v
  Write-Host "[OK]      Standalone Node.js found: $nodeVer ($nodeExe)"
} elseif ($Apply) {
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host '[APPLY]   Installing OpenJS.NodeJS.LTS via winget...'
    & $winget.Source install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
    $env:PATH = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $nodeExe = Resolve-NodeExe
    if ($nodeExe) {
      Write-Host "[APPLIED] Node.js installed at $nodeExe."
    } else {
      Write-Warning 'Node.js install finished, but node.exe was not found on refreshed PATH. Open a new terminal and re-run.'
    }
  } else {
    Write-Warning 'winget.exe not found. Please install Node.js 22 LTS from https://nodejs.org/.'
  }
} else {
  Write-Host '[PENDING] Standalone Node.js not found on OS PATH (would install OpenJS.NodeJS.LTS via winget with -Apply).'
}

$pnpmCmd = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if ($pnpmCmd) {
  Write-Host "[OK]      pnpm found: $($pnpmCmd.Source)"
} elseif ($Apply -and $nodeExe) {
  $corepack = Join-Path (Split-Path -Parent $nodeExe) 'corepack.cmd'
  if (Test-Path $corepack) {
    Write-Host '[APPLY]   Enabling pnpm via Corepack...'
    & $corepack enable
    & $corepack prepare pnpm@latest --activate
    Write-Host '[APPLIED] pnpm activated via Corepack.'
  } else {
    Write-Warning 'corepack.cmd not found beside node.exe. Install pnpm via: npm install -g pnpm'
  }
} else {
  Write-Host '[PENDING] pnpm not found on OS PATH (would enable via Corepack with -Apply).'
}

# 4. Android Studio JDK 17 (JAVA_HOME), Android SDK (ANDROID_HOME) & android/local.properties
$jbrPath = 'C:\Program Files\Android\Android Studio\jbr'
if (Test-Path $jbrPath) {
  if ($Apply) {
    [Environment]::SetEnvironmentVariable('JAVA_HOME', $jbrPath, 'User')
    $env:JAVA_HOME = $jbrPath
    Update-UserPathEntry (Join-Path $jbrPath 'bin') | Out-Null
    Write-Host "[APPLIED] Set User JAVA_HOME=$jbrPath"
  } else {
    Write-Host "[OK]      Android Studio JDK detected at $jbrPath (would set User JAVA_HOME with -Apply)."
  }
} else {
  Write-Host '[PENDING] Android Studio JDK (C:\Program Files\Android\Android Studio\jbr) not installed yet.'
}

$sdkPath = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
if (Test-Path $sdkPath) {
  if ($Apply) {
    [Environment]::SetEnvironmentVariable('ANDROID_HOME', $sdkPath, 'User')
    [Environment]::SetEnvironmentVariable('ANDROID_SDK_ROOT', $sdkPath, 'User')
    $env:ANDROID_HOME = $sdkPath
    $env:ANDROID_SDK_ROOT = $sdkPath
    Update-UserPathEntry (Join-Path $sdkPath 'platform-tools') | Out-Null
    Update-UserPathEntry (Join-Path $sdkPath 'emulator') | Out-Null
    Write-Host "[APPLIED] Set User ANDROID_HOME & ANDROID_SDK_ROOT=$sdkPath"

    if (Test-Path $androidDir) {
      $escapedSdk = $sdkPath -replace '\\', '\\' -replace ':', '\:'
      $localProps = Join-Path $androidDir 'local.properties'
      Set-Content -Path $localProps -Value "sdk.dir=$escapedSdk" -Encoding Ascii
      Write-Host "[APPLIED] Wrote $localProps"
    }
  } else {
    Write-Host "[OK]      Android SDK detected at $sdkPath (would configure env vars & local.properties with -Apply)."
  }
} else {
  Write-Host "[PENDING] Android SDK ($sdkPath) not installed yet."
}

# 5. Optional Windows Firewall rules for Private LAN phone testing (API :3000 & Metro :8081)
if ($ConfigureFirewall) {
  $rules = @(
    @{ Name = 'ReadWell API Dev (TCP 3000)'; Port = 3000 },
    @{ Name = 'ReadWell Expo Metro (TCP 8081)'; Port = 8081 }
  )
  foreach ($r in $rules) {
    $existing = Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue
    if ($existing) {
      Write-Host "[OK]      Firewall rule already exists: $($r.Name)"
    } elseif ($Apply -and $isAdmin) {
      New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Protocol TCP -LocalPort $r.Port -Action Allow -Profile Private | Out-Null
      Write-Host "[APPLIED] Added Private inbound firewall rule: $($r.Name)"
    } else {
      Write-Host "[PENDING] Would add Private inbound firewall rule: $($r.Name)"
    }
  }
}

# 6. Run Doctor scorecard if node is available
$doctorScript = Join-Path $PSScriptRoot 'doctor-env.mjs'
$doctorNode = if ($nodeExe) { $nodeExe } else { (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
if ($doctorNode -and (Test-Path $doctorScript)) {
  Write-Host ''
  & $doctorNode $doctorScript
}
