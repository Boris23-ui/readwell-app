#!/usr/bin/env node
/**
 * EAS Build pre-install hook: ensures Rust + required mobile targets are
 * installed on Linux/macOS EAS workers, then compiles `libtinyasr.a` from the
 * vendored offline `tinyasr` crate.
 */
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const buildScript = path.join(__dirname, 'build-tinyasr-native.mjs');

function getCargoBinDir() {
  return process.env.CARGO_HOME
    ? path.join(process.env.CARGO_HOME, 'bin')
    : path.join(os.homedir(), '.cargo', 'bin');
}

function hasCommand(cmd, env) {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore', env });
    return true;
  } catch {
    return false;
  }
}

function main() {
  if (!process.env.EAS_BUILD) {
    console.log('[eas-install-rust] Not running inside EAS Build; skipping automatic rustup install.');
    return;
  }

  const cargoBinDir = getCargoBinDir();
  const env = {
    ...process.env,
    PATH: `${cargoBinDir}${path.delimiter}${process.env.PATH || ''}`,
  };

  if (!hasCommand('rustup', env)) {
    console.log('[eas-install-rust] Installing Rust toolchain via rustup...');
    execSync('curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal', {
      stdio: 'inherit',
      env,
    });
  }

  const easPlatform = (process.env.EAS_BUILD_PLATFORM || '').toLowerCase();
  const buildPlatform = easPlatform === 'ios' ? 'ios' : easPlatform === 'android' ? 'android' : 'all';

  if (buildPlatform === 'android' || buildPlatform === 'all') {
    execFileSync('rustup', ['target', 'add', 'aarch64-linux-android', 'x86_64-linux-android'], {
      stdio: 'inherit',
      env,
    });
  }
  if ((buildPlatform === 'ios' || buildPlatform === 'all') && process.platform === 'darwin') {
    execFileSync(
      'rustup',
      ['target', 'add', 'aarch64-apple-ios', 'aarch64-apple-ios-sim', 'x86_64-apple-ios'],
      { stdio: 'inherit', env },
    );
  }

  if (fs.existsSync(buildScript)) {
    execFileSync(process.execPath, [buildScript, '--platform', buildPlatform], {
      stdio: 'inherit',
      env: {
        ...env,
        TINYASR_REQUIRE_NATIVE: '1',
      },
    });
  }
}

try {
  main();
} catch (err) {
  console.error(err?.message || err);
  process.exit(1);
}
