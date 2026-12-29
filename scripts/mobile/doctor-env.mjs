import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const appDir = path.join(repoRoot, 'artifacts', 'readwell');
const strictMode = process.argv.includes('--strict');
const platform = process.platform; // 'win32' | 'darwin' | 'linux'

const entries = [];

function record(status, label, detail = '', fix = '', required = false) {
  entries.push({ status, label, detail, fix, required });
  const tag =
    status === 'READY'
      ? '[READY]  '
      : status === 'PENDING'
        ? '[PENDING]'
        : '[INFO]   ';
  console.log(`${tag} ${label}${detail ? ` — ${detail}` : ''}`);
  if (fix && status === 'PENDING') {
    console.log(`          Fix: ${fix}`);
  }
}

function tryExec(cmd, args = [], timeout = 6000) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    });
    return { ok: true, out: out.trim() };
  } catch (err) {
    return {
      ok: false,
      out: (err?.stdout?.toString() || '').trim(),
      err: (err?.stderr?.toString() || err?.message || '').trim(),
    };
  }
}

function findRealPathOnOs(binName) {
  if (platform === 'win32') {
    const r = tryExec('where.exe', [binName]);
    if (!r.ok || !r.out) return null;
    const lines = r.out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    // Ignore the scratch Antigravity console shim when reporting standalone OS PATH readiness.
    const real = lines.find((l) => !/\.gemini\\antigravity\\brain/i.test(l));
    return { all: lines, standalone: real ?? null };
  }
  const r = tryExec('which', [binName]);
  if (!r.ok || !r.out) return null;
  const first = r.out.split(/\r?\n/)[0]?.trim();
  return first ? { all: [first], standalone: first } : null;
}

function getSystemPathDirs() {
  if (platform === 'win32') {
    const ps = tryExec('powershell.exe', [
      '-NoProfile',
      '-Command',
      '[Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")',
    ]);
    if (ps.ok && ps.out) {
      return ps.out
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return (process.env.PATH || '').split(path.delimiter).filter(Boolean);
}

function findBinaryInDirs(dirs, fileNames) {
  for (const dir of dirs) {
    for (const name of fileNames) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function getPrivateLanIps() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (
        info.address.startsWith('192.168.') ||
        info.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(info.address)
      ) {
        ips.push({ name, address: info.address });
      }
    }
  }
  return ips;
}

function checkHostHardware() {
  console.log('\n=== Hardware & Virtualization ===');
  const totalRamGb = os.totalmem() / (1024 ** 3);
  const ramRounded = totalRamGb.toFixed(1);
  if (totalRamGb >= 24) {
    record('READY', 'System RAM', `${ramRounded} GB (comfortable for Gradle + Android Emulator / Xcode)`);
  } else {
    record(
      'INFO',
      'System RAM',
      `${ramRounded} GB detected (recommend 24–32 GB for smooth Android Emulator + IDE)`,
    );
  }

  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model?.trim() || 'Unknown CPU';
  record('INFO', 'CPU', `${cpuModel} (${cpus.length} logical threads)`);

  if (platform === 'win32') {
    const ps = tryExec('powershell.exe', [
      '-NoProfile',
      '-Command',
      '$p = Get-CimInstance Win32_Processor | Select-Object -First 1; ' +
        '$c = Get-CimInstance Win32_ComputerSystem; ' +
        '$lp = (Get-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\FileSystem" -Name LongPathsEnabled -ErrorAction SilentlyContinue).LongPathsEnabled; ' +
        '@{ virt = [bool]$p.VirtualizationFirmwareEnabled; hv = [bool]$c.HypervisorPresent; lp = $lp } | ConvertTo-Json -Compress',
    ]);
    if (ps.ok && ps.out) {
      try {
        const info = JSON.parse(ps.out);
        const isAmd = /amd|ryzen/i.test(cpuModel);
        if (info.virt) {
          record('READY', 'BIOS Hardware Virtualization', isAmd ? 'SVM Mode enabled' : 'VT-x enabled');
        } else {
          record(
            'PENDING',
            'BIOS Hardware Virtualization',
            isAmd ? 'Disabled (enable SVM Mode in BIOS)' : 'Disabled (enable VT-x in BIOS)',
            isAmd
              ? 'Reboot into BIOS/UEFI -> Advanced / CPU Configuration -> Enable SVM Mode'
              : 'Reboot into BIOS/UEFI -> Enable Intel Virtualization Technology (VT-x)',
            true,
          );
        }

        if (info.hv) {
          record('READY', 'Windows Hypervisor Platform', 'Active (WHPX ready for Android Emulator)');
        } else {
          record(
            'PENDING',
            'Windows Hypervisor Platform',
            'Inactive',
            'Run scripts/mobile/setup-windows-host.ps1 -Apply as Administrator, then reboot',
            true,
          );
        }

        if (Number(info.lp) === 1) {
          record('READY', 'Windows Long Paths (LongPathsEnabled)', 'Enabled (1)');
        } else {
          record(
            'PENDING',
            'Windows Long Paths (LongPathsEnabled)',
            `Disabled (${info.lp ?? 0}) — RN 0.81 CMake/Ninja paths can exceed 260 chars`,
            'Run scripts/mobile/setup-windows-host.ps1 -Apply as Administrator',
            true,
          );
        }
      } catch {
        record('INFO', 'Windows Virtualization Probe', 'Could not parse PowerShell output');
      }
    }
  } else if (platform === 'darwin') {
    const isArm = process.arch === 'arm64';
    record(
      'READY',
      'macOS Architecture',
      isArm ? 'Apple Silicon (arm64 — native Simulator + fast builds)' : 'Intel Mac (x86_64)',
    );
  }
}

function checkNodeAndPnpm() {
  console.log('\n=== Node.js, pnpm & Monorepo Layout ===');
  const osPathDirs = getSystemPathDirs();
  const nodeHit = findBinaryInDirs(osPathDirs, platform === 'win32' ? ['node.exe'] : ['node']);
  if (nodeHit) {
    const ver = tryExec(nodeHit, ['-v']);
    const major = ver.ok ? Number(ver.out.replace(/^v/, '').split('.')[0]) : 0;
    if (major >= 22) {
      record('READY', 'Standalone Node.js on OS PATH', `${ver.out} (${nodeHit})`);
    } else {
      record(
        'PENDING',
        'Standalone Node.js on OS PATH',
        `${ver.out || 'unknown'} at ${nodeHit} (recommend Node 22+)`,
        platform === 'win32'
          ? 'winget install OpenJS.NodeJS.LTS'
          : 'Install Node 22 LTS via nvm or Homebrew (brew install node@22)',
        true,
      );
    }
  } else {
    record(
      'PENDING',
      'Standalone Node.js on OS PATH',
      'Not found in Windows/OS PATH (required by Gradle & CocoaPods)',
      platform === 'win32'
        ? 'Run scripts/mobile/setup-windows-host.ps1 -Apply (or winget install OpenJS.NodeJS.LTS)'
        : 'Install Node 22 LTS via Homebrew (brew install node@22) or nvm',
      true,
    );
  }

  const pnpmHit = findBinaryInDirs(
    osPathDirs,
    platform === 'win32' ? ['pnpm.cmd', 'pnpm.exe', 'pnpm'] : ['pnpm'],
  );
  if (pnpmHit) {
    const ver = tryExec(pnpmHit, ['-v']);
    record('READY', 'pnpm on OS PATH', `${ver.ok ? ver.out : 'found'} (${pnpmHit})`);
  } else {
    record(
      'PENDING',
      'pnpm on OS PATH',
      'Not found in OS PATH',
      'After installing Node.js, run: corepack enable && corepack prepare pnpm@latest --activate',
      true,
    );
  }

  // Check whether node_modules is hoisted (configured via .npmrc node-linker=hoisted).
  const expoLink = path.join(appDir, 'node_modules', 'expo');
  const rootExpo = path.join(repoRoot, 'node_modules', 'expo');
  let isIsolated = false;
  try {
    if (fs.existsSync(expoLink)) {
      const stat = fs.lstatSync(expoLink);
      if (stat.isSymbolicLink()) {
        const target = fs.readlinkSync(expoLink);
        if (target.includes('.pnpm')) {
          isIsolated = true;
        }
      }
    }
  } catch {
    // ignore
  }

  if (!isIsolated && (fs.existsSync(rootExpo) || fs.existsSync(expoLink))) {
    record('READY', 'pnpm Hoisted node_modules', 'Hoisted layout active for Gradle/CocoaPods');
  } else {
    record(
      'PENDING',
      'pnpm Hoisted node_modules',
      'Still using isolated .pnpm junctions (.npmrc already has node-linker=hoisted)',
      'Once pnpm is installed, run: pnpm install (from repo root)',
      false,
    );
  }
}

function checkAndroidToolchain() {
  console.log('\n=== Android Studio & SDK Toolchain ===');
  const jbrCandidates =
    platform === 'win32'
      ? [
          process.env.JAVA_HOME,
          'C:\\Program Files\\Android\\Android Studio\\jbr',
          'C:\\Program Files\\Eclipse Adoptium\\jdk-17',
        ]
      : platform === 'darwin'
        ? [
            process.env.JAVA_HOME,
            '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
          ]
        : [process.env.JAVA_HOME, '/usr/lib/jvm/java-17-openjdk-amd64'];

  const javaHome = jbrCandidates.find((p) => p && fs.existsSync(p));
  if (javaHome) {
    const javaBin = path.join(javaHome, 'bin', platform === 'win32' ? 'java.exe' : 'java');
    const ver = fs.existsSync(javaBin) ? tryExec(javaBin, ['-version']) : { ok: false, err: '' };
    const verLine = (ver.out || ver.err || '').split(/\r?\n/)[0] || javaHome;
    record(
      process.env.JAVA_HOME ? 'READY' : 'PENDING',
      'JDK 17 / JAVA_HOME',
      process.env.JAVA_HOME ? verLine : `Found at ${javaHome}, but JAVA_HOME env var is unset`,
      process.env.JAVA_HOME
        ? ''
        : platform === 'win32'
          ? 'Run scripts/mobile/setup-windows-host.ps1 -Apply'
          : `export JAVA_HOME="${javaHome}"`,
      true,
    );
  } else {
    record(
      'PENDING',
      'JDK 17 / JAVA_HOME',
      'Not installed yet (bundled with Android Studio)',
      'Install Android Studio (includes JetBrains Runtime JDK 17/21)',
      true,
    );
  }

  const sdkCandidates =
    platform === 'win32'
      ? [
          process.env.ANDROID_HOME,
          process.env.ANDROID_SDK_ROOT,
          process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : null,
        ]
      : platform === 'darwin'
        ? [
            process.env.ANDROID_HOME,
            process.env.ANDROID_SDK_ROOT,
            path.join(os.homedir(), 'Library', 'Android', 'sdk'),
          ]
        : [
            process.env.ANDROID_HOME,
            process.env.ANDROID_SDK_ROOT,
            path.join(os.homedir(), 'Android', 'Sdk'),
          ];

  const sdkRoot = sdkCandidates.find((p) => p && fs.existsSync(p));
  if (sdkRoot) {
    const envOk = Boolean(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT);
    record(
      envOk ? 'READY' : 'PENDING',
      'Android SDK (ANDROID_HOME)',
      envOk ? sdkRoot : `Found at ${sdkRoot}, but ANDROID_HOME is unset`,
      envOk
        ? ''
        : platform === 'win32'
          ? 'Run scripts/mobile/setup-windows-host.ps1 -Apply'
          : `export ANDROID_HOME="${sdkRoot}"`,
      true,
    );

    const api35 = fs.existsSync(path.join(sdkRoot, 'platforms', 'android-35'));
    record(
      api35 ? 'READY' : 'PENDING',
      'Android SDK Platform 35',
      api35 ? 'Installed' : 'Not found under platforms/android-35',
      'Android Studio -> Settings -> SDK Manager -> install Android 15 (API 35)',
      true,
    );

    const ndkDir = path.join(sdkRoot, 'ndk');
    const ndkVersions = fs.existsSync(ndkDir)
      ? fs.readdirSync(ndkDir).filter((d) => !d.startsWith('.'))
      : [];
    record(
      ndkVersions.length > 0 ? 'READY' : 'PENDING',
      'Android NDK (Side by side)',
      ndkVersions.length > 0 ? ndkVersions.join(', ') : 'Not installed (required for RN 0.81 C++/Reanimated)',
      'Android Studio -> SDK Manager -> SDK Tools -> check NDK (Side by side) & CMake',
      true,
    );

    const adbHit = findRealPathOnOs('adb')?.standalone ||
      (fs.existsSync(path.join(sdkRoot, 'platform-tools', platform === 'win32' ? 'adb.exe' : 'adb'))
        ? path.join(sdkRoot, 'platform-tools', platform === 'win32' ? 'adb.exe' : 'adb')
        : null);
    record(
      adbHit ? 'READY' : 'PENDING',
      'Android adb',
      adbHit || 'Missing',
      'Add SDK platform-tools to PATH',
      true,
    );

    const emuHit =
      findRealPathOnOs('emulator')?.standalone ||
      (fs.existsSync(path.join(sdkRoot, 'emulator', platform === 'win32' ? 'emulator.exe' : 'emulator'))
        ? path.join(sdkRoot, 'emulator', platform === 'win32' ? 'emulator.exe' : 'emulator')
        : null);
    record(
      emuHit ? 'READY' : 'PENDING',
      'Android Emulator',
      emuHit || 'Missing',
      'Android Studio -> SDK Manager -> SDK Tools -> Android Emulator',
      false,
    );
  } else {
    record(
      'PENDING',
      'Android SDK (ANDROID_HOME)',
      'Not installed yet',
      'Install Android Studio and complete the SDK setup wizard (API 35, Build-Tools, NDK, CMake, Emulator)',
      true,
    );
  }

  const localPropsPath = path.join(appDir, 'android', 'local.properties');
  if (fs.existsSync(localPropsPath)) {
    record('READY', 'android/local.properties', localPropsPath);
  } else {
    record(
      'PENDING',
      'android/local.properties',
      'Not created yet (auto-generated once SDK is installed)',
      platform === 'win32'
        ? 'Run scripts/mobile/setup-windows-host.ps1 -Apply after installing Android Studio'
        : 'Created automatically by Android Studio or setup script',
      false,
    );
  }
}

function checkIosToolchain() {
  console.log('\n=== macOS & Xcode Toolchain ===');
  if (platform !== 'darwin') {
    record(
      'INFO',
      'Xcode & iOS Simulator',
      'Skipped on non-macOS host — ready for Day-1 macOS setup via bash scripts/mobile/setup-macos-host.sh',
    );
    return;
  }

  const xcodeSelect = tryExec('xcode-select', ['-p']);
  record(
    xcodeSelect.ok ? 'READY' : 'PENDING',
    'Xcode Command Line Tools',
    xcodeSelect.ok ? xcodeSelect.out : 'Missing',
    'xcode-select --install',
    true,
  );

  const xcodebuild = tryExec('xcodebuild', ['-version']);
  record(
    xcodebuild.ok ? 'READY' : 'PENDING',
    'Xcode',
    xcodebuild.ok ? xcodebuild.out.replace(/\r?\n/g, ' · ') : 'Not installed',
    'Install Xcode from the Mac App Store, then run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer',
    true,
  );

  const pod = tryExec('pod', ['--version']);
  record(
    pod.ok ? 'READY' : 'PENDING',
    'CocoaPods',
    pod.ok ? pod.out : 'Missing',
    'brew install cocoapods',
    true,
  );

  const lang = process.env.LANG || '';
  if (/utf-?8/i.test(lang)) {
    record('READY', 'UTF-8 Locale (LANG)', lang);
  } else {
    record(
      'PENDING',
      'UTF-8 Locale (LANG)',
      `"${lang}" (CocoaPods requires UTF-8)`,
      'Add export LANG=en_US.UTF-8 to ~/.zshrc',
      true,
    );
  }

  const iosWorkspace = path.join(appDir, 'ios', 'Lire.xcworkspace');
  record(
    fs.existsSync(iosWorkspace) ? 'READY' : 'PENDING',
    'ios/Lire.xcworkspace',
    fs.existsSync(iosWorkspace) ? 'Generated' : 'Not yet generated on this Mac',
    'bash scripts/mobile/setup-macos-host.sh',
    false,
  );
}

function checkLanNetworking() {
  console.log('\n=== Physical Phone LAN Testing ===');
  const ips = getPrivateLanIps();
  if (ips.length === 0) {
    record('INFO', 'Private LAN IPv4', 'No private LAN adapter detected');
    return;
  }
  const primary = ips[0];
  record(
    'INFO',
    'Detected LAN IPv4',
    ips.map((i) => `${i.address} (${i.name})`).join(', '),
  );
  record(
    'INFO',
    'Physical Device API URL',
    `Set EXPO_PUBLIC_API_URL=http://${primary.address}:3000 when testing on a phone over Wi-Fi`,
  );
}

console.log(`ReadWell (Lire) React Native Environment Doctor — ${platform} (${os.arch()})`);
checkHostHardware();
checkNodeAndPnpm();
checkAndroidToolchain();
checkIosToolchain();
checkLanNetworking();

const pendingRequired = entries.filter((e) => e.required && e.status === 'PENDING');
const pendingTotal = entries.filter((e) => e.status === 'PENDING');
const readyTotal = entries.filter((e) => e.status === 'READY');

console.log(
  `\nSummary: ${readyTotal.length} ready, ${pendingTotal.length} pending (${pendingRequired.length} required for this OS).`,
);

if (strictMode && pendingRequired.length > 0) {
  process.exit(1);
}
