// Ensures Android builds target minSdkVersion >= 26 (Android 8.0), which is
// required by Google's ML Kit GenAI Prompt API (com.google.mlkit:genai-prompt)
// used by the local ReadWellLocalAI Expo module for on-device Gemini Nano.
const { withGradleProperties } = require('expo/config-plugins');

const REQUIRED_MIN_SDK = 26;

module.exports = function withLocalAiNative(config) {
  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const existing = props.find(
      (item) => item.type === 'property' && item.key === 'android.minSdkVersion',
    );
    if (existing) {
      const current = Number(existing.value);
      if (!Number.isFinite(current) || current < REQUIRED_MIN_SDK) {
        existing.value = String(REQUIRED_MIN_SDK);
      }
    } else {
      props.push({
        type: 'property',
        key: 'android.minSdkVersion',
        value: String(REQUIRED_MIN_SDK),
      });
    }
    return cfg;
  });
};
