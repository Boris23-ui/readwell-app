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
    expect(eas.build?.preview?.android?.buildType).toBe('apk');
    expect(eas.build?.production?.android?.buildType).toBe('app-bundle');
  });
});
