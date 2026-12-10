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
  });
});
