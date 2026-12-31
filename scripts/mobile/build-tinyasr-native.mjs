#!/usr/bin/env node
/**
 * Cross-compiles the vendored zero-dependency `tinyasr` Rust crate into static
 * C-API archives (`libtinyasr.a`) for Android (arm64-v8a, x86_64) and iOS
 * (device arm64 + simulator universal arm64/x86_64).
 *
 * Usage:
 *   node scripts/mobile/build-tinyasr-native.mjs [--platform android|ios|all]
 *
 * Set TINYASR_REQUIRE_NATIVE=1 (used in CI and EAS Build) to fail hard if
 * `cargo` or required targets/NDK are unavailable. Without it, hosts missing
 * Rust emit a warning and exit 0 so unrelated development is not blocked.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const moduleDir = path.join(repoRoot, 'artifacts', 'readwell', 'modules', 'readwell-tinyasr');
const rustCrateDir = path.join(moduleDir, 'rust', 'tinyasr');
const androidPrebuiltRoot = path.join(moduleDir, 'android', 'prebuilt');
const iosPrebuiltRoot = path.join(moduleDir, 'ios', 'prebuilt');

const requireNative = process.env.TINYASR_REQUIRE_NATIVE === '1';

function parsePlatformArg() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--platform' && args[i + 1]) {
      return args[i + 1].toLowerCase();
    }
    if (arg.startsWith('--platform=')) {
      return arg.slice('--platform='.length).toLowerCase();
    }
  }
  return 'all';
}

function findCargoBinary() {
  const isWin = process.platform === 'win32';
  const binName = isWin ? 'cargo.exe' : 'cargo';
  const candidates = [
    process.env.CARGO_HOME ? path.join(process.env.CARGO_HOME, 'bin', binName) : null,
    path.join(os.homedir(), '.cargo', 'bin', binName),
  ].filter(Boolean);

  try {
    execFileSync(binName, ['--version'], { stdio: 'ignore' });
    return binName;
  } catch {
    // Fall through to well-known locations.
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function hasCargoNdk(cargoBin) {
  try {
    execFileSync(cargoBin, ['ndk', '--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function findAndroidNdkRoot() {
  const explicit = process.env.ANDROID_NDK_HOME || process.env.ANDROID_NDK_ROOT || process.env.ANDROID_NDK_LATEST_HOME;
  if (explicit && fs.existsSync(explicit)) {
    return explicit;
  }

  const sdkCandidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Android', 'sdk')
        : path.join(os.homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);

  for (const sdkRoot of sdkCandidates) {
    const ndkParent = path.join(sdkRoot, 'ndk');
    if (!fs.existsSync(ndkParent)) continue;
    const versions = fs
      .readdirSync(ndkParent, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .reverse();
    if (versions.length > 0) {
      return path.join(ndkParent, versions[0]);
    }
  }
  return null;
}

function resolveNdkHostPrebuiltDir(ndkRoot) {
  const prebuiltDir = path.join(ndkRoot, 'toolchains', 'llvm', 'prebuilt');
  if (!fs.existsSync(prebuiltDir)) return null;
  const preferred =
    process.platform === 'win32'
      ? ['windows-x86_64']
      : process.platform === 'darwin'
        ? ['darwin-arm64', 'darwin-x86_64']
        : ['linux-x86_64'];
  for (const name of preferred) {
    const full = path.join(prebuiltDir, name);
    if (fs.existsSync(full)) return full;
  }
  const entries = fs.readdirSync(prebuiltDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  return entries.length > 0 ? path.join(prebuiltDir, entries[0].name) : null;
}

function buildAndroid(cargoBin) {
  const abis = [
    { abi: 'arm64-v8a', target: 'aarch64-linux-android', apiPrefix: 'aarch64-linux-android26-clang' },
    { abi: 'x86_64', target: 'x86_64-linux-android', apiPrefix: 'x86_64-linux-android26-clang' },
  ];

  const useCargoNdk = hasCargoNdk(cargoBin);
  const ndkRoot = findAndroidNdkRoot();
  if (!ndkRoot) {
    const msg =
      '[build-tinyasr-native] Android NDK not found (set ANDROID_NDK_HOME or install NDK under ANDROID_HOME/ndk).';
    if (requireNative) {
      throw new Error(msg);
    }
    console.warn(`WARN  ${msg}`);
    return;
  }

  const hostToolchain = resolveNdkHostPrebuiltDir(ndkRoot);
  if (!hostToolchain && !useCargoNdk) {
    const msg = `[build-tinyasr-native] Could not locate LLVM prebuilt toolchain inside ${ndkRoot}.`;
    if (requireNative) {
      throw new Error(msg);
    }
    console.warn(`WARN  ${msg}`);
    return;
  }

  for (const spec of abis) {
    const outDir = path.join(androidPrebuiltRoot, spec.abi);
    const outArchive = path.join(outDir, 'libtinyasr.a');
    fs.mkdirSync(outDir, { recursive: true });

    console.log(`[build-tinyasr-native] Building Android ${spec.abi} (${spec.target})...`);

    if (useCargoNdk) {
      execFileSync(
        cargoBin,
        ['ndk', '-t', spec.abi, '--platform', '26', 'build', '--release', '--features', 'c-api', '--offline'],
        {
          cwd: rustCrateDir,
          stdio: 'inherit',
          env: {
            ...process.env,
            ANDROID_NDK_HOME: ndkRoot,
          },
        },
      );
    } else {
      const binDir = path.join(hostToolchain, 'bin');
      const clangExt = process.platform === 'win32' ? '.cmd' : '';
      const arExt = process.platform === 'win32' ? '.exe' : '';
      const cc = path.join(binDir, `${spec.apiPrefix}${clangExt}`);
      const ar = path.join(binDir, `llvm-ar${arExt}`);
      const upperTarget = spec.target.replace(/-/g, '_').toUpperCase();
      const lowerTarget = spec.target.replace(/-/g, '_');

      execFileSync(
        cargoBin,
        ['build', '--release', '--features', 'c-api', '--offline', '--target', spec.target],
        {
          cwd: rustCrateDir,
          stdio: 'inherit',
          env: {
            ...process.env,
            [`CC_${lowerTarget}`]: cc,
            [`AR_${lowerTarget}`]: ar,
            [`CARGO_TARGET_${upperTarget}_LINKER`]: cc,
            [`CARGO_TARGET_${upperTarget}_AR`]: ar,
          },
        },
      );
    }

    const builtArchive = path.join(rustCrateDir, 'target', spec.target, 'release', 'libtinyasr.a');
    if (!fs.existsSync(builtArchive)) {
      throw new Error(`Expected built archive missing: ${builtArchive}`);
    }
    fs.copyFileSync(builtArchive, outArchive);
    const sizeMb = (fs.statSync(outArchive).size / (1024 * 1024)).toFixed(2);
    console.log(`[build-tinyasr-native] Wrote ${outArchive} (${sizeMb} MB)`);
  }
}

function buildIos(cargoBin) {
  if (process.platform !== 'darwin') {
    const msg = '[build-tinyasr-native] iOS cross-compilation requires macOS with Xcode.';
    if (requireNative) {
      throw new Error(msg);
    }
    console.log(`SKIP  ${msg}`);
    return;
  }

  const targets = [
    'aarch64-apple-ios',
    'aarch64-apple-ios-sim',
    'x86_64-apple-ios',
  ];

  for (const target of targets) {
    console.log(`[build-tinyasr-native] Building iOS target ${target}...`);
    execFileSync(
      cargoBin,
      ['build', '--release', '--features', 'c-api', '--offline', '--target', target],
      {
        cwd: rustCrateDir,
        stdio: 'inherit',
        env: {
          ...process.env,
          IPHONEOS_DEPLOYMENT_TARGET: '15.1',
        },
      },
    );
  }

  const deviceDir = path.join(iosPrebuiltRoot, 'device');
  const simDir = path.join(iosPrebuiltRoot, 'simulator');
  fs.mkdirSync(deviceDir, { recursive: true });
  fs.mkdirSync(simDir, { recursive: true });

  const deviceSrc = path.join(rustCrateDir, 'target', 'aarch64-apple-ios', 'release', 'libtinyasr.a');
  const simArmSrc = path.join(rustCrateDir, 'target', 'aarch64-apple-ios-sim', 'release', 'libtinyasr.a');
  const simX64Src = path.join(rustCrateDir, 'target', 'x86_64-apple-ios', 'release', 'libtinyasr.a');

  const deviceOut = path.join(deviceDir, 'libtinyasr.a');
  const simOut = path.join(simDir, 'libtinyasr.a');

  fs.copyFileSync(deviceSrc, deviceOut);
  execFileSync('lipo', ['-create', simArmSrc, simX64Src, '-output', simOut], { stdio: 'inherit' });

  console.log(`[build-tinyasr-native] Wrote ${deviceOut} and universal ${simOut}`);
}

function main() {
  const platform = parsePlatformArg();
  if (!['android', 'ios', 'all'].includes(platform)) {
    throw new Error(`Invalid --platform value "${platform}". Expected android, ios, or all.`);
  }

  if (!fs.existsSync(path.join(rustCrateDir, 'Cargo.toml'))) {
    throw new Error(`Vendored tinyasr crate missing at ${rustCrateDir}`);
  }

  const cargoBin = findCargoBinary();
  if (!cargoBin) {
    const msg =
      '[build-tinyasr-native] Rust toolchain (cargo) not found. Install rustup or build via GitHub Actions CI / EAS Build.';
    if (requireNative) {
      throw new Error(msg);
    }
    console.warn(`WARN  ${msg}`);
    console.warn('WARN  Skipping native libtinyasr.a compilation on this host.');
    return;
  }

  if (platform === 'android' || platform === 'all') {
    buildAndroid(cargoBin);
  }
  if (platform === 'ios' || platform === 'all') {
    buildIos(cargoBin);
  }
}

try {
  main();
} catch (err) {
  console.error(err?.message || err);
  process.exit(1);
}
