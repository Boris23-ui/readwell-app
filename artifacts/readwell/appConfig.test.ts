import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

// Guards the native settings the LAN local-AI path (Ollama / LM Studio / PocketPal) needs
// in standalone builds. Expo Go ignores these, so regressions only show up in store builds.
const appJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'app.json'), 'utf8'));
const expo = appJson.expo;

describe('app.json local AI network access', () => {
  it('lets iOS reach local-network AI servers over HTTP', () => {
    const plist = expo.ios?.infoPlist ?? {};
    expect(plist.NSAppTransportSecurity?.NSAllowsLocalNetworking).toBe(true);
    expect(plist.NSAppTransportSecurity?.NSAllowsArbitraryLoads).not.toBe(true);
    expect(typeof plist.NSLocalNetworkUsageDescription).toBe('string');
    expect(plist.NSLocalNetworkUsageDescription.length).toBeGreaterThan(10);
  });

  it('lets Android release builds reach LAN AI servers over HTTP', () => {
    expect(expo.plugins).toContain('./plugins/withLocalAiCleartext');

    // Run the config plugin and inspect the manifest change it applies.
    const withPlugin = require('./plugins/withLocalAiCleartext');
    const cfg = withPlugin({ name: 'ReadWell', slug: 'readwell' });
    const manifest = { manifest: { application: [{ $: { 'android:name': '.MainApplication' } }] } };
    return cfg.mods.android.manifest({ ...cfg, modResults: manifest, modRequest: {} }).then((out: any) => {
      expect(out.modResults.manifest.application[0].$['android:usesCleartextTraffic']).toBe('true');
    });
  });

  it('configures Android minSdkVersion >= 26 for ML Kit GenAI Prompt API', () => {
    expect(expo.plugins).toContain('./plugins/withLocalAiNative');

    const withNative = require('./plugins/withLocalAiNative');
    const cfg = withNative({ name: 'ReadWell', slug: 'readwell' });
    const baseProps = [{ type: 'property', key: 'android.minSdkVersion', value: '24' }];
    return cfg.mods.android.gradleProperties({ ...cfg, modResults: baseProps, modRequest: {} }).then((out: any) => {
      const entry = out.modResults.find((p: any) => p.type === 'property' && p.key === 'android.minSdkVersion');
      expect(Number(entry?.value)).toBeGreaterThanOrEqual(26);
    });
  });

  it('does not downgrade Android minSdkVersion if already above 26', () => {
    const withNative = require('./plugins/withLocalAiNative');
    const cfg = withNative({ name: 'ReadWell', slug: 'readwell' });
    const higherProps = [{ type: 'property', key: 'android.minSdkVersion', value: '29' }];
    return cfg.mods.android.gradleProperties({ ...cfg, modResults: higherProps, modRequest: {} }).then((out: any) => {
      const entry = out.modResults.find((p: any) => p.type === 'property' && p.key === 'android.minSdkVersion');
      expect(entry?.value).toBe('29');
    });
  });

  it('registers the local Expo module for Apple Foundation Models and Android Gemini Nano', () => {
    const modConfigPath = path.resolve(__dirname, 'modules/readwell-local-ai/expo-module.config.json');
    expect(fs.existsSync(modConfigPath)).toBe(true);
    const modConfig = JSON.parse(fs.readFileSync(modConfigPath, 'utf8'));
    expect(modConfig.platforms).toEqual(expect.arrayContaining(['apple', 'android']));
    expect(modConfig.apple?.modules).toContain('ReadWellLocalAIModule');
    expect(modConfig.android?.modules).toContain('expo.modules.readwelllocalai.ReadWellLocalAIModule');

    const nativeSources = [
      'modules/readwell-local-ai/ios/ReadWellLocalAI.podspec',
      'modules/readwell-local-ai/ios/ReadWellLocalAIModule.swift',
      'modules/readwell-local-ai/android/build.gradle',
      'modules/readwell-local-ai/android/src/main/java/expo/modules/readwelllocalai/ReadWellLocalAIModule.kt',
    ];
    for (const rel of nativeSources) {
      expect(fs.existsSync(path.resolve(__dirname, rel))).toBe(true);
    }

    // Ensure .gitignore anchors generated root /ios/ and /android/ instead of
    // silently ignoring modules/readwell-local-ai/{ios,android} during EAS uploads.
    const gitignore = fs.readFileSync(path.resolve(__dirname, '.gitignore'), 'utf8');
    const lines = gitignore.split(/\r?\n/).map((l) => l.trim());
    expect(lines).not.toContain('ios/');
    expect(lines).not.toContain('android/');
    expect(lines).toContain('/ios/');
    expect(lines).toContain('/android/');
  });
});

describe('app.json universal mobile & tablet readiness', () => {
  it('supports iPhone, iPad multitasking, and Android edge-to-edge + adaptive icons', () => {
    expect(expo.orientation).toBe('default');

    expect(expo.ios?.supportsTablet).toBe(true);
    expect(expo.ios?.bundleIdentifier).toBe('com.readwell.app');
    expect(expo.ios?.requireFullScreen).toBe(false);
    expect(typeof expo.ios?.infoPlist?.NSPhotoLibraryUsageDescription).toBe('string');

    expect(expo.android?.package).toBe('com.readwell.app');
    expect(expo.android?.edgeToEdgeEnabled).toBe(true);
    expect(expo.android?.softwareKeyboardLayoutMode).toBe('resize');
    expect(expo.android?.adaptiveIcon?.foregroundImage).toBe('./assets/images/icon.png');
    expect(expo.android?.adaptiveIcon?.backgroundColor).toBe('#FFFDF8');
    expect(expo.android?.permissions).toEqual(
      expect.arrayContaining(['android.permission.CAMERA', 'android.permission.INTERNET']),
    );

    expect(expo.web?.bundler).toBe('metro');
    expect(expo.web?.display).toBe('standalone');
  });

  it('provides EAS build profiles for development, preview APK/IPA, and store production', () => {
    const easPath = path.resolve(__dirname, 'eas.json');
    expect(fs.existsSync(easPath)).toBe(true);
    const eas = JSON.parse(fs.readFileSync(easPath, 'utf8'));
    expect(eas.build?.development?.developmentClient).toBe(true);
    expect(eas.build?.['development-simulator']?.developmentClient).toBe(true);
    expect(eas.build?.['development-simulator']?.ios?.simulator).toBe(true);
    expect(eas.build?.preview?.android?.buildType).toBe('apk');
    expect(eas.build?.preview?.env?.NODE_ENV).toBe('production');
    expect(eas.build?.production?.android?.buildType).toBe('app-bundle');
    expect(eas.build?.production?.env?.NODE_ENV).toBe('production');
    expect(eas.build?.production?.autoIncrement).toBe(true);
  });

  it('keeps runtime and native packages in dependencies instead of devDependencies', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));
    const deps = pkg.dependencies ?? {};
    const devDeps = pkg.devDependencies ?? {};
    const requiredRuntimePackages = [
      'expo',
      'expo-router',
      'expo-constants',
      'expo-document-picker',
      'expo-font',
      'expo-haptics',
      'expo-image',
      'expo-image-picker',
      'expo-linking',
      'expo-splash-screen',
      'expo-status-bar',
      'expo-system-ui',
      'expo-web-browser',
      'react',
      'react-dom',
      'react-native',
      'react-native-gesture-handler',
      'react-native-keyboard-controller',
      'react-native-reanimated',
      'react-native-safe-area-context',
      'react-native-screens',
      'react-native-svg',
      'react-native-web',
      'react-native-worklets',
      '@react-native-async-storage/async-storage',
      '@tanstack/react-query',
      '@supabase/supabase-js',
      '@expo/vector-icons',
      'zod',
    ];
    for (const name of requiredRuntimePackages) {
      expect(deps[name], `${name} should be in dependencies`).toBeDefined();
      expect(devDeps[name], `${name} should not be in devDependencies`).toBeUndefined();
    }
  });

  it('configures Gradle heap/metaspace, AndroidX, 64-bit ABIs, and TTS queries via withMobileMonorepo', async () => {
    expect(expo.plugins).toContain('./plugins/withMobileMonorepo');

    const speechManifestPath = path.resolve(
      __dirname,
      'modules/readwell-speech/android/src/main/AndroidManifest.xml',
    );
    expect(fs.existsSync(speechManifestPath)).toBe(true);
    expect(fs.readFileSync(speechManifestPath, 'utf8')).toContain('android.intent.action.TTS_SERVICE');

    const withMobileMonorepo = require('./plugins/withMobileMonorepo');
    const cfg = withMobileMonorepo({ name: 'ReadWell', slug: 'readwell' });
    const baseProps = [
      { type: 'property', key: 'org.gradle.jvmargs', value: '-Xmx2048m -XX:MaxMetaspaceSize=512m' },
      { type: 'property', key: 'reactNativeArchitectures', value: 'armeabi-v7a,arm64-v8a,x86,x86_64' },
    ];
    const gradleOut = await cfg.mods.android.gradleProperties({ ...cfg, modResults: baseProps, modRequest: {} });
    const jvm = gradleOut.modResults.find((p: any) => p.type === 'property' && p.key === 'org.gradle.jvmargs');
    const androidX = gradleOut.modResults.find((p: any) => p.type === 'property' && p.key === 'android.useAndroidX');
    const arch = gradleOut.modResults.find((p: any) => p.type === 'property' && p.key === 'reactNativeArchitectures');
    expect(jvm?.value).toContain('-Xmx4096m');
    expect(jvm?.value).toContain('-XX:MaxMetaspaceSize=1024m');
    expect(jvm?.value).toContain('-Dfile.encoding=UTF-8');
    expect(androidX?.value).toBe('true');
    expect(arch?.value).toBe('arm64-v8a,x86_64');

    const manifest = { manifest: { queries: [{ intent: [] }], application: [{ $: { 'android:name': '.MainApplication' } }] } };
    const manifestOut = await cfg.mods.android.manifest({ ...cfg, modResults: manifest, modRequest: {} });
    const actions = (manifestOut.modResults.manifest.queries ?? []).flatMap((q: any) =>
      (q.intent ?? []).flatMap((i: any) => (i.action ?? []).map((a: any) => a?.$?.['android:name'])),
    );
    expect(actions).toContain('android.intent.action.TTS_SERVICE');

    // Calling again should remain idempotent (no duplicate TTS_SERVICE intent).
    const manifestOut2 = await cfg.mods.android.manifest({ ...cfg, modResults: manifestOut.modResults, modRequest: {} });
    const actions2 = (manifestOut2.modResults.manifest.queries ?? []).flatMap((q: any) =>
      (q.intent ?? []).flatMap((i: any) => (i.action ?? []).map((a: any) => a?.$?.['android:name'])),
    );
    expect(actions2.filter((a: string) => a === 'android.intent.action.TTS_SERVICE')).toHaveLength(1);
  });

  it('enables on-device TinyASR microphone permissions consistently on Android, iOS, and expo-image-picker', () => {
    expect(expo.android?.permissions).toContain('android.permission.RECORD_AUDIO');
    expect(expo.android?.blockedPermissions ?? []).not.toContain('android.permission.RECORD_AUDIO');
    const plist = expo.ios?.infoPlist ?? {};
    expect(typeof plist.NSMicrophoneUsageDescription).toBe('string');
    expect(plist.NSMicrophoneUsageDescription.length).toBeGreaterThan(10);
    const imagePickerPlugin = (expo.plugins ?? []).find(
      (entry: unknown) => Array.isArray(entry) && entry[0] === 'expo-image-picker',
    );
    expect(imagePickerPlugin).toBeDefined();
    // Must not be `false`, which makes expo-image-picker add tools:node="remove" on RECORD_AUDIO.
    expect(imagePickerPlugin[1]?.microphonePermission).not.toBe(false);
    expect(typeof imagePickerPlugin[1]?.photosPermission).toBe('string');
  });

  it('registers the local Expo module for on-device TinyASR speech recognition and WebAssembly assets', () => {
    const modConfigPath = path.resolve(__dirname, 'modules/readwell-tinyasr/expo-module.config.json');
    expect(fs.existsSync(modConfigPath)).toBe(true);
    const modConfig = JSON.parse(fs.readFileSync(modConfigPath, 'utf8'));
    expect(modConfig.platforms).toEqual(expect.arrayContaining(['apple', 'android']));
    expect(modConfig.apple?.modules).toContain('ReadWellTinyAsrModule');
    expect(modConfig.android?.modules).toContain('expo.modules.readwelltinyasr.ReadWellTinyAsrModule');

    const requiredFiles = [
      'modules/readwell-tinyasr/ios/ReadWellTinyAsr.podspec',
      'modules/readwell-tinyasr/ios/TinyAsrBridge.h',
      'modules/readwell-tinyasr/ios/TinyAsrBridge.c',
      'modules/readwell-tinyasr/ios/ReadWellTinyAsrModule.swift',
      'modules/readwell-tinyasr/android/build.gradle',
      'modules/readwell-tinyasr/android/CMakeLists.txt',
      'modules/readwell-tinyasr/android/src/main/cpp/tinyasr_jni.c',
      'modules/readwell-tinyasr/android/src/main/java/expo/modules/readwelltinyasr/ReadWellTinyAsrModule.kt',
      'modules/readwell-tinyasr/rust/tinyasr/Cargo.toml',
      'modules/readwell-tinyasr/rust/tinyasr/include/tinyasr.h',
      'public/tinyasr/tinyasr.wasm',
      'public/tinyasr/tinyasr-relaxed.wasm',
    ];
    for (const rel of requiredFiles) {
      expect(fs.existsSync(path.resolve(__dirname, rel)), `Missing ${rel}`).toBe(true);
    }
  });

  it('configures verified deep links for iOS Associated Domains and Android App Links', () => {
    expect(expo.ios?.associatedDomains).toContain('applinks:readwell.app');

    const filters = expo.android?.intentFilters ?? [];
    const appLinkFilter = filters.find((f: any) => f.action === 'VIEW' && f.autoVerify === true);
    expect(appLinkFilter).toBeDefined();
    expect(appLinkFilter.category).toEqual(expect.arrayContaining(['BROWSABLE', 'DEFAULT']));
    const prefixes = (appLinkFilter.data ?? [])
      .filter((d: any) => d.scheme === 'https' && d.host === 'readwell.app')
      .map((d: any) => d.pathPrefix);
    expect(prefixes).toEqual(expect.arrayContaining(['/login', '/import', '/billing', '/reader']));
  });

  it('declares iOS camera usage description and non-exempt encryption flag', () => {
    const plist = expo.ios?.infoPlist ?? {};
    expect(typeof plist.NSCameraUsageDescription).toBe('string');
    expect(plist.NSCameraUsageDescription.length).toBeGreaterThan(10);
    expect(plist.ITSAppUsesNonExemptEncryption).toBe(false);
  });

  it('configures Metro nodeModulesPaths for both project and workspace root', () => {
    const Module = require('node:module');
    const metroPath = require.resolve('./metro.config.js');
    const originalLoad = Module._load;
    delete require.cache[metroPath];
    let metroConfig: any;
    try {
      Module._load = function (request: string, parent: unknown, isMain: boolean) {
        if (request === 'expo/metro-config') {
          return {
            getDefaultConfig: () => ({
              watchFolders: [],
              resolver: {},
            }),
          };
        }
        return originalLoad.call(this, request, parent, isMain);
      };
      metroConfig = require(metroPath);
    } finally {
      Module._load = originalLoad;
      delete require.cache[metroPath];
    }

    const projectModules = fs.realpathSync(path.resolve(__dirname, 'node_modules'));
    const workspaceModules = fs.realpathSync(path.resolve(__dirname, '../../node_modules'));
    const workspaceRoot = fs.realpathSync(path.resolve(__dirname, '../..'));
    expect(metroConfig.resolver?.nodeModulesPaths).toEqual(
      expect.arrayContaining([projectModules, workspaceModules]),
    );
    expect(metroConfig.watchFolders).toContain(workspaceRoot);
    const blockList = metroConfig.resolver?.blockList;
    const patterns = Array.isArray(blockList) ? blockList : [blockList];
    expect(patterns.some((p: RegExp) => p instanceof RegExp && p.test('node_modules/pkg_tmp_123/foo'))).toBe(true);
  });
});
