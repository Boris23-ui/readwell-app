$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$sourcePng = Join-Path $repoRoot 'artifacts\readwell\assets\images\icon.png'
$icoPath = Join-Path $PSScriptRoot 'readwell.ico'
$launchVbs = Join-Path $PSScriptRoot 'launch-readwell.vbs'
$stopPs1 = Join-Path $PSScriptRoot 'stop-readwell.ps1'
$buildPs1 = Join-Path $PSScriptRoot 'build-desktop.ps1'

if (-not (Test-Path $sourcePng)) {
  throw "Source icon PNG not found: $sourcePng"
}

# Convert icon.png to a valid 256x256 PNG-embedded Windows .ico
$srcBitmap = [System.Drawing.Bitmap]::new($sourcePng)
try {
  $resized = [System.Drawing.Bitmap]::new(256, 256, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  try {
    $gfx = [System.Drawing.Graphics]::FromImage($resized)
    try {
      $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $gfx.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
      $gfx.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $gfx.DrawImage($srcBitmap, 0, 0, 256, 256)
    } finally {
      $gfx.Dispose()
    }

    $pngStream = [System.IO.MemoryStream]::new()
    try {
      $resized.Save($pngStream, [System.Drawing.Imaging.ImageFormat]::Png)
      $pngBytes = $pngStream.ToArray()
    } finally {
      $pngStream.Dispose()
    }
  } finally {
    $resized.Dispose()
  }
} finally {
  $srcBitmap.Dispose()
}

$icoBytes = [System.IO.MemoryStream]::new()
try {
  $writer = [System.IO.BinaryWriter]::new($icoBytes)
  try {
    # ICONDIR header (6 bytes)
    $writer.Write([uint16]0)   # Reserved
    $writer.Write([uint16]1)   # Type = 1 (ICO)
    $writer.Write([uint16]1)   # Count = 1 image

    # ICONDIRENTRY (16 bytes)
    $writer.Write([byte]0)     # Width (0 = 256px)
    $writer.Write([byte]0)     # Height (0 = 256px)
    $writer.Write([byte]0)     # Color palette count
    $writer.Write([byte]0)     # Reserved
    $writer.Write([uint16]1)   # Color planes
    $writer.Write([uint16]32)  # Bits per pixel
    $writer.Write([uint32]$pngBytes.Length)
    $writer.Write([uint32]22)  # Offset (6 + 16 = 22)

    $writer.Write($pngBytes)
    $writer.Flush()
    [System.IO.File]::WriteAllBytes($icoPath, $icoBytes.ToArray())
  } finally {
    $writer.Dispose()
  }
} finally {
  $icoBytes.Dispose()
}

$shell = New-Object -ComObject WScript.Shell

function New-Shortcut {
  param(
    [string]$ShortcutPath,
    [string]$TargetPath,
    [string]$Arguments,
    [string]$WorkingDirectory,
    [string]$IconLocation,
    [string]$Description
  )
  $parentDir = Split-Path -Parent $ShortcutPath
  if (-not (Test-Path $parentDir)) {
    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
  }
  $shortcut = $shell.CreateShortcut($ShortcutPath)
  $shortcut.TargetPath = $TargetPath
  $shortcut.Arguments = $Arguments
  $shortcut.WorkingDirectory = $WorkingDirectory
  $shortcut.IconLocation = $IconLocation
  $shortcut.Description = $Description
  $shortcut.Save()
}

$desktopDir = [Environment]::GetFolderPath('Desktop')
$programsDir = [Environment]::GetFolderPath('Programs')
$startMenuFolder = Join-Path $programsDir 'ReadWell'

$desktopShortcut = Join-Path $desktopDir 'ReadWell.lnk'
$startAppShortcut = Join-Path $startMenuFolder 'ReadWell.lnk'
$startStopShortcut = Join-Path $startMenuFolder 'Stop ReadWell Server.lnk'
$startRebuildShortcut = Join-Path $startMenuFolder 'Rebuild ReadWell Desktop.lnk'

New-Shortcut `
  -ShortcutPath $desktopShortcut `
  -TargetPath 'wscript.exe' `
  -Arguments """$launchVbs""" `
  -WorkingDirectory $repoRoot `
  -IconLocation "$icoPath,0" `
  -Description 'Launch ReadWell Desktop Reading Companion'

New-Shortcut `
  -ShortcutPath $startAppShortcut `
  -TargetPath 'wscript.exe' `
  -Arguments """$launchVbs""" `
  -WorkingDirectory $repoRoot `
  -IconLocation "$icoPath,0" `
  -Description 'Launch ReadWell Desktop Reading Companion'

New-Shortcut `
  -ShortcutPath $startStopShortcut `
  -TargetPath 'powershell.exe' `
  -Arguments "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""$stopPs1""" `
  -WorkingDirectory $repoRoot `
  -IconLocation 'shell32.dll,27' `
  -Description 'Stop background ReadWell Desktop servers'

New-Shortcut `
  -ShortcutPath $startRebuildShortcut `
  -TargetPath 'powershell.exe' `
  -Arguments "-NoProfile -ExecutionPolicy Bypass -File ""$buildPs1""" `
  -WorkingDirectory $repoRoot `
  -IconLocation "$icoPath,0" `
  -Description 'Rebuild ReadWell Desktop API and Web bundles'

Write-Output "Installed ReadWell icon and shortcuts:"
Write-Output "  Icon             : $icoPath"
Write-Output "  Desktop shortcut : $desktopShortcut"
Write-Output "  Start Menu app   : $startAppShortcut"
Write-Output "  Start Menu stop  : $startStopShortcut"
Write-Output "  Start Menu build : $startRebuildShortcut"
