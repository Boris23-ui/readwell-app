import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const appDir = path.join(repoRoot, 'artifacts', 'readwell');
const appPkgPath = path.join(appDir, 'package.json');
const lockfilePath = path.join(repoRoot, 'pnpm-lock.yaml');
const includeBundleCheck = process.argv.includes('--bundle');

const results = [];

function pass(label, detail = '') {
  results.push({ ok: true, label, detail });
  console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`);
}

function fail(label, detail = '') {
  results.push({ ok: false, label, detail });
  console.error(`FAIL  ${label}${detail ? `: ${detail}` : ''}`);
}

function warn(label, detail = '') {
  console.warn(`WARN  ${label}${detail ? `: ${detail}` : ''}`);
}

function unquoteYaml(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseReadwellLockfileSection(lockText) {
  const lines = lockText.split(/\r?\n/);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === '  artifacts/readwell:') {
      start = i;
    } else if (start !== -1 && /^  \S/.test(lines[i])) {
      end = i;
      break;
    }
  }
  if (start === -1) {
    throw new Error('Could not find "  artifacts/readwell:" section in pnpm-lock.yaml');
  }

  const sections = { dependencies: {}, devDependencies: {} };
  let currentSection = null;
  let currentPkg = null;

  for (let i = start + 1; i < end; i++) {
    const line = lines[i];
    if (line === '    dependencies:') {
      currentSection = 'dependencies';
      currentPkg = null;
    } else if (line === '    devDependencies:') {
      currentSection = 'devDependencies';
      currentPkg = null;
    } else if (/^    \S/.test(line)) {
      currentSection = null;
      currentPkg = null;
    } else if (currentSection && line.startsWith('      ') && !line.startsWith('        ') && line.endsWith(':')) {
      currentPkg = unquoteYaml(line.slice(6, -1));
      sections[currentSection][currentPkg] = {};
    } else if (currentSection && currentPkg && line.startsWith('        specifier:')) {
      sections[currentSection][currentPkg].specifier = unquoteYaml(line.slice('        specifier:'.length));
    } else if (currentSection && currentPkg && line.startsWith('        version:')) {
      sections[currentSection][currentPkg].version = unquoteYaml(line.slice('        version:'.length));
    }
  }

  return sections;
}

function checkPackageJsonMatchesLockfile() {
  const appPkg = JSON.parse(fs.readFileSync(appPkgPath, 'utf8'));
  const lockText = fs.readFileSync(lockfilePath, 'utf8');
  const lockSections = parseReadwellLockfileSection(lockText);

  const mismatches = [];
  for (const section of ['dependencies', 'devDependencies']) {
    const pkgMap = appPkg[section] ?? {};
    const lockMap = lockSections[section] ?? {};
    const pkgKeys = Object.keys(pkgMap).sort();
    const lockKeys = Object.keys(lockMap).sort();

    for (const key of pkgKeys) {
      if (!(key in lockMap)) {
        mismatches.push(`${section}.${key}: present in package.json, missing in pnpm-lock.yaml`);
      } else if (lockMap[key].specifier !== pkgMap[key]) {
        mismatches.push(
          `${section}.${key}: specifier mismatch (package.json=${pkgMap[key]}, lockfile=${lockMap[key].specifier})`,
        );
      }
    }
    for (const key of lockKeys) {
      if (!(key in pkgMap)) {
        mismatches.push(`${section}.${key}: present in pnpm-lock.yaml, missing in package.json`);
      }
    }
  }

  if (mismatches.length === 0) {
    pass(
      'package.json <-> pnpm-lock.yaml 1-to-1 match',
      `${Object.keys(appPkg.dependencies ?? {}).length} dependencies, ${Object.keys(appPkg.devDependencies ?? {}).length} devDependencies`,
    );
  } else {
    fail('package.json <-> pnpm-lock.yaml 1-to-1 match', mismatches.join('; '));
  }
}

function resolveAutolinkingBin() {
  const appRequire = createRequire(appPkgPath);
  const expoPkgPath = appRequire.resolve('expo/package.json');
  const expoRequire = createRequire(expoPkgPath);
  const autolinkingPkgPath = expoRequire.resolve('expo-modules-autolinking/package.json');
  return path.join(path.dirname(autolinkingPkgPath), 'bin', 'expo-modules-autolinking.js');
}

function checkAutolinking() {
  let autolinkingBin;
  try {
    autolinkingBin = resolveAutolinkingBin();
  } catch (err) {
    fail('Resolve expo-modules-autolinking via expo/package.json', err.message);
    return;
  }

  const modulesDir = path.join(appDir, 'modules');
  const expectedLocalModules = [];
  for (const name of ['readwell-local-ai', 'readwell-speech', 'readwell-tinyasr']) {
    const configPath = path.join(modulesDir, name, 'expo-module.config.json');
    if (fs.existsSync(configPath)) {
      expectedLocalModules.push(name);
    } else if (name === 'readwell-local-ai' || name === 'readwell-tinyasr') {
      fail('Local Expo module present', `${name} missing expo-module.config.json`);
    } else {
      warn('Optional/in-progress local Expo module not yet present', name);
    }
  }

  for (const platform of ['android', 'apple']) {
    try {
      const stdout = execFileSync(
        process.execPath,
        [autolinkingBin, 'resolve', '--platform', platform, '--json'],
        { cwd: appDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const data = JSON.parse(stdout);
      const foundNames = (data.modules ?? []).map((m) => m.packageName);
      const missingLocal = expectedLocalModules.filter((name) => !foundNames.includes(name));
      if (missingLocal.length > 0) {
        fail(
          `expo-modules-autolinking (${platform})`,
          `missing local modules: ${missingLocal.join(', ')}`,
        );
      } else {
        pass(
          `expo-modules-autolinking (${platform})`,
          `${foundNames.length} modules incl. ${expectedLocalModules.join(', ')}`,
        );
      }
    } catch (err) {
      fail(`expo-modules-autolinking (${platform})`, err.stderr?.toString().trim() || err.message);
    }
  }

  for (const platform of ['android', 'ios']) {
    try {
      const stdout = execFileSync(
        process.execPath,
        [autolinkingBin, 'react-native-config', '--platform', platform, '--json'],
        { cwd: appDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const data = JSON.parse(stdout);
      const depCount = Object.keys(data.dependencies ?? {}).length;
      if (depCount === 0) {
        fail(`react-native-config (${platform})`, 'no autolinked React Native dependencies found');
      } else {
        pass(`react-native-config (${platform})`, `${depCount} native dependencies`);
      }
    } catch (err) {
      fail(`react-native-config (${platform})`, err.stderr?.toString().trim() || err.message);
    }
  }
}

function checkGeneratedAndroid() {
  const androidDir = path.join(appDir, 'android');
  if (!fs.existsSync(androidDir)) {
    console.log('SKIP  Android generated project checks (artifacts/readwell/android/ not present)');
    return;
  }

  const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
  const buildGradlePath = path.join(androidDir, 'app', 'build.gradle');
  const gradlePropsPath = path.join(androidDir, 'gradle.properties');

  if (!fs.existsSync(manifestPath)) {
    fail('AndroidManifest.xml exists', manifestPath);
  } else {
    const manifest = fs.readFileSync(manifestPath, 'utf8');
    const hasManifestPackage = /package\s*=\s*"com\.readwell\.app"/.test(manifest);
    const hasGradleAppId =
      fs.existsSync(buildGradlePath) &&
      /applicationId\s+['"]com\.readwell\.app['"]/.test(fs.readFileSync(buildGradlePath, 'utf8'));

    if (hasManifestPackage || hasGradleAppId) {
      pass('Android package/applicationId is com.readwell.app');
    } else {
      fail('Android package/applicationId is com.readwell.app', 'not found in AndroidManifest.xml or app/build.gradle');
    }

    if (/android:usesCleartextTraffic\s*=\s*"true"/.test(manifest)) {
      pass('Android manifest enables android:usesCleartextTraffic="true"');
    } else {
      fail('Android manifest enables android:usesCleartextTraffic="true"');
    }

    if (/android:scheme\s*=\s*"readwell"/.test(manifest)) {
      pass('Android manifest registers readwell URL scheme');
    } else {
      fail('Android manifest registers readwell URL scheme');
    }

    const permissionTags = manifest.match(/<uses-permission[^>]*android\.permission\.RECORD_AUDIO[^>]*>/g) ?? [];
    const activeRecordAudio = permissionTags.filter((tag) => !/tools:node\s*=\s*"remove"/.test(tag));
    if (activeRecordAudio.length > 0) {
      pass('Android manifest grants RECORD_AUDIO for on-device TinyASR');
    } else {
      fail('Android manifest grants RECORD_AUDIO for on-device TinyASR', 'permission missing or removed');
    }

    if (/android\.intent\.action\.TTS_SERVICE/.test(manifest)) {
      pass('Android manifest declares TTS_SERVICE <queries> intent (Android 11–15)');
    } else {
      fail('Android manifest declares TTS_SERVICE <queries> intent (Android 11–15)');
    }
  }

  if (!fs.existsSync(gradlePropsPath)) {
    fail('android/gradle.properties exists', gradlePropsPath);
  } else {
    const propsText = fs.readFileSync(gradlePropsPath, 'utf8');
    const props = {};
    for (const line of propsText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx === -1) continue;
      props[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
    }

    const minSdk = Number(props['android.minSdkVersion']);
    if (Number.isFinite(minSdk) && minSdk >= 26) {
      pass('Android gradle.properties minSdkVersion >= 26', `minSdkVersion=${minSdk}`);
    } else {
      fail('Android gradle.properties minSdkVersion >= 26', `got ${props['android.minSdkVersion']}`);
    }

    if (props['newArchEnabled'] === 'true') {
      pass('Android gradle.properties newArchEnabled=true');
    } else {
      fail('Android gradle.properties newArchEnabled=true', `got ${props['newArchEnabled']}`);
    }

    const jvmArgs = props['org.gradle.jvmargs'] ?? '';
    if (/-Xmx4096m\b/.test(jvmArgs)) {
      pass('Android gradle.properties includes -Xmx4096m');
    } else {
      fail('Android gradle.properties includes -Xmx4096m', `got "${jvmArgs}"`);
    }

    const archs = (props['reactNativeArchitectures'] ?? '').replace(/\s+/g, '');
    if (archs === 'arm64-v8a,x86_64') {
      pass('Android gradle.properties targets 64-bit ABIs', archs);
    } else {
      fail('Android gradle.properties targets 64-bit ABIs', `got "${archs}"`);
    }
  }
}

function findIosInfoPlist(iosDir) {
  for (const entry of fs.readdirSync(iosDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(iosDir, entry.name, 'Info.plist');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function checkIosPrebuildConfigFallback() {
  const expoBin = path.join(appDir, 'node_modules', 'expo', 'bin', 'cli');
  try {
    const stdout = execFileSync(
      process.execPath,
      [expoBin, 'config', '--type', 'prebuild', '--json'],
      {
        cwd: appDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' },
      },
    );
    const jsonStart = stdout.indexOf('{');
    if (jsonStart === -1) {
      fail('iOS prebuild config JSON', 'no JSON output from expo config');
      return;
    }
    const cfg = JSON.parse(stdout.slice(jsonStart));
    const ios = cfg.ios ?? {};
    const plist = ios.infoPlist ?? {};
    if (ios.bundleIdentifier === 'com.readwell.app') {
      pass('iOS prebuild config bundleIdentifier is com.readwell.app');
    } else {
      fail('iOS prebuild config bundleIdentifier is com.readwell.app', `got ${ios.bundleIdentifier}`);
    }
    if (cfg.scheme === 'readwell') {
      pass('iOS prebuild config registers readwell URL scheme');
    } else {
      fail('iOS prebuild config registers readwell URL scheme', `got ${cfg.scheme}`);
    }
    if (plist.NSAppTransportSecurity?.NSAllowsLocalNetworking === true) {
      pass('iOS prebuild config enables NSAllowsLocalNetworking');
    } else {
      fail('iOS prebuild config enables NSAllowsLocalNetworking');
    }
    if (typeof plist.NSCameraUsageDescription === 'string' && plist.NSCameraUsageDescription.length > 0) {
      pass('iOS prebuild config defines NSCameraUsageDescription');
    } else {
      fail('iOS prebuild config defines NSCameraUsageDescription');
    }
    if (typeof plist.NSPhotoLibraryUsageDescription === 'string' && plist.NSPhotoLibraryUsageDescription.length > 0) {
      pass('iOS prebuild config defines NSPhotoLibraryUsageDescription');
    } else {
      fail('iOS prebuild config defines NSPhotoLibraryUsageDescription');
    }
    if (plist.ITSAppUsesNonExemptEncryption === false) {
      pass('iOS prebuild config sets ITSAppUsesNonExemptEncryption=false');
    } else {
      fail('iOS prebuild config sets ITSAppUsesNonExemptEncryption=false');
    }
    if (Array.isArray(ios.associatedDomains) && ios.associatedDomains.includes('applinks:readwell.app')) {
      pass('iOS prebuild config includes applinks:readwell.app');
    } else {
      fail('iOS prebuild config includes applinks:readwell.app');
    }
    if (typeof plist.NSMicrophoneUsageDescription === 'string' && plist.NSMicrophoneUsageDescription.length > 10) {
      pass('iOS prebuild config defines NSMicrophoneUsageDescription');
    } else {
      fail('iOS prebuild config defines NSMicrophoneUsageDescription', 'missing or too short');
    }
  } catch (err) {
    fail('iOS prebuild config evaluation', err.stderr?.toString().trim() || err.message);
  }
}

function checkGeneratedIos() {
  const iosDir = path.join(appDir, 'ios');
  if (!fs.existsSync(iosDir)) {
    console.log('INFO  ios/ not generated on this OS — validating evaluated iOS prebuild config instead');
    checkIosPrebuildConfigFallback();
    return;
  }

  const podfilePath = path.join(iosDir, 'Podfile');
  if (fs.existsSync(podfilePath)) {
    pass('ios/Podfile exists');
  } else {
    fail('ios/Podfile exists', podfilePath);
  }

  const infoPlistPath = findIosInfoPlist(iosDir);
  if (!infoPlistPath) {
    fail('ios/*/Info.plist exists', `not found under ${iosDir}`);
    return;
  }

  const plist = fs.readFileSync(infoPlistPath, 'utf8');

  if (/<string>readwell<\/string>/.test(plist)) {
    pass('iOS Info.plist registers readwell URL scheme');
  } else {
    fail('iOS Info.plist registers readwell URL scheme');
  }

  if (/<key>NSAllowsLocalNetworking<\/key>\s*<true\s*\/>/.test(plist)) {
    pass('iOS Info.plist enables NSAllowsLocalNetworking');
  } else {
    fail('iOS Info.plist enables NSAllowsLocalNetworking');
  }

  if (/<key>NSCameraUsageDescription<\/key>/.test(plist)) {
    pass('iOS Info.plist defines NSCameraUsageDescription');
  } else {
    fail('iOS Info.plist defines NSCameraUsageDescription');
  }

  if (/<key>NSPhotoLibraryUsageDescription<\/key>/.test(plist)) {
    pass('iOS Info.plist defines NSPhotoLibraryUsageDescription');
  } else {
    fail('iOS Info.plist defines NSPhotoLibraryUsageDescription');
  }

  if (/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\s*\/>/.test(plist)) {
    pass('iOS Info.plist sets ITSAppUsesNonExemptEncryption=false');
  } else {
    fail('iOS Info.plist sets ITSAppUsesNonExemptEncryption=false');
  }

  if (/<key>NSMicrophoneUsageDescription<\/key>/.test(plist)) {
    pass('iOS Info.plist defines NSMicrophoneUsageDescription');
  } else {
    fail('iOS Info.plist defines NSMicrophoneUsageDescription', 'missing key');
  }
}

function findBundleFiles(dir) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...findBundleFiles(full));
    } else if (/\.(js|hbc|bundle)$/i.test(entry.name)) {
      const size = fs.statSync(full).size;
      if (size > 0) {
        found.push({ path: full, size });
      }
    }
  }
  return found;
}

function checkBundles() {
  if (!includeBundleCheck) {
    console.log('SKIP  JS/HBC export bundle check (pass --bundle to run)');
    return;
  }

  const expoBin = path.join(appDir, 'node_modules', 'expo', 'bin', 'cli');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'readwell-verify-bundle-'));

  try {
    for (const platform of ['android', 'ios']) {
      const outDir = path.join(tmpRoot, platform);
      execFileSync(
        process.execPath,
        [expoBin, 'export', '--platform', platform, '--output-dir', outDir],
        {
          cwd: appDir,
          stdio: 'inherit',
          env: {
            ...process.env,
            CI: '1',
            EXPO_NO_TELEMETRY: '1',
          },
        },
      );

      const metadataPath = path.join(outDir, 'metadata.json');
      const bundles = findBundleFiles(outDir);
      if (!fs.existsSync(metadataPath)) {
        fail(`expo export (${platform}) metadata.json`, 'missing metadata.json');
      } else if (bundles.length === 0) {
        fail(`expo export (${platform}) bundle`, 'no non-empty .js/.hbc/.bundle files found');
      } else {
        pass(
          `expo export (${platform})`,
          `${bundles.length} bundle file(s), largest ${Math.max(...bundles.map((b) => b.size))} bytes`,
        );
      }
    }
  } catch (err) {
    fail('expo export bundle verification', err.message);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

console.log('[verify-native] Running ReadWell native verification checks...\n');
checkPackageJsonMatchesLockfile();
checkAutolinking();
checkGeneratedAndroid();
checkGeneratedIos();
checkBundles();

const failed = results.filter((r) => !r.ok);
console.log(`\n[verify-native] Summary: ${results.length - failed.length} passed, ${failed.length} failed.`);
if (failed.length > 0) {
  process.exit(1);
}
