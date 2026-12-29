import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const appDir = path.join(repoRoot, 'artifacts', 'readwell');
const expoBin = path.join(appDir, 'node_modules', 'expo', 'bin', 'cli');

if (!fs.existsSync(expoBin)) {
  console.error(`[prebuild-mobile] Expo CLI binary not found at ${expoBin}`);
  process.exit(1);
}

const clean = process.argv.includes('--clean');
const isWindows = process.platform === 'win32';
const platformArg = isWindows ? 'android' : 'all';
const args = ['prebuild', '--platform', platformArg, '--no-install'];
if (clean) {
  args.push('--clean');
}

if (isWindows) {
  console.log(
    '[prebuild-mobile] Note: Expo CLI skips generating ios/ on Windows. Prebuilding android/ locally; iOS ios/ generates on macOS/Linux CI and EAS Build.',
  );
}
console.log(`[prebuild-mobile] Running: node ${path.relative(repoRoot, expoBin)} ${args.join(' ')}`);

const result = spawnSync(process.execPath, [expoBin, ...args], {
  cwd: appDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    CI: '1',
    EXPO_NO_TELEMETRY: '1',
  },
});

if (result.error) {
  console.error(`[prebuild-mobile] Failed to spawn Expo CLI: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`[prebuild-mobile] Expo prebuild exited with code ${result.status}`);
  process.exit(result.status ?? 1);
}

const androidManifest = path.join(appDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (!fs.existsSync(androidManifest)) {
  console.error(`[prebuild-mobile] Missing expected Android manifest: ${androidManifest}`);
  process.exit(1);
}
console.log(`[prebuild-mobile] Verified Android manifest: ${path.relative(repoRoot, androidManifest)}`);

if (!isWindows) {
  const iosDir = path.join(appDir, 'ios');
  let infoPlistPath = null;
  if (fs.existsSync(iosDir)) {
    for (const entry of fs.readdirSync(iosDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(iosDir, entry.name, 'Info.plist');
      if (fs.existsSync(candidate)) {
        infoPlistPath = candidate;
        break;
      }
    }
  }

  if (!infoPlistPath) {
    console.error(`[prebuild-mobile] Missing expected iOS Info.plist under ${iosDir}/*/Info.plist`);
    process.exit(1);
  }
  console.log(`[prebuild-mobile] Verified iOS Info.plist: ${path.relative(repoRoot, infoPlistPath)}`);
}
