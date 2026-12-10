// Allows plain-HTTP requests in Android release builds so ReadWell can reach
// local-network AI servers (Ollama, LM Studio, PocketPal) that don't serve TLS.
// Requests to local AI are already restricted to loopback / private LAN hosts by
// `isAllowedLocalEndpoint` in utils/localAi.ts; all cloud traffic uses HTTPS.
const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

module.exports = function withLocalAiCleartext(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.$['android:usesCleartextTraffic'] = 'true';
    return cfg;
  });
};
