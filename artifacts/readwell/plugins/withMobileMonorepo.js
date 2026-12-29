// Ensures Gradle builds inside a pnpm monorepo have sufficient heap/metaspace
// memory, AndroidX enabled, 64-bit ABIs by default for faster C++/CMake builds,
// and Android 11–15 TTS package visibility (<queries> TTS_SERVICE intent).
const { withAndroidManifest, withGradleProperties } = require('expo/config-plugins');

const MIN_HEAP_MB = 4096;
const MIN_METASPACE_MB = 1024;
const REQUIRED_ENCODING = '-Dfile.encoding=UTF-8';
const DEFAULT_FOUR_ABIS = 'armeabi-v7a,arm64-v8a,x86,x86_64';
const OPTIMIZED_64BIT_ABIS = 'arm64-v8a,x86_64';
const TTS_SERVICE_ACTION = 'android.intent.action.TTS_SERVICE';

function toMegabytes(value, unit) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  switch (unit.toLowerCase()) {
    case 'g':
      return num * 1024;
    case 'm':
      return num;
    case 'k':
      return num / 1024;
    default:
      return num;
  }
}

function normalizeJvmArgs(rawValue) {
  let value = typeof rawValue === 'string' ? rawValue.trim() : '';

  const xmxMatch = value.match(/-Xmx(\d+)([kKmMgG])/);
  if (xmxMatch) {
    if (toMegabytes(xmxMatch[1], xmxMatch[2]) < MIN_HEAP_MB) {
      value = value.replace(/-Xmx\d+[kKmMgG]/, `-Xmx${MIN_HEAP_MB}m`);
    }
  } else {
    value = `${value} -Xmx${MIN_HEAP_MB}m`.trim();
  }

  const metaspaceMatch = value.match(/-XX:MaxMetaspaceSize=(\d+)([kKmMgG])/);
  if (metaspaceMatch) {
    if (toMegabytes(metaspaceMatch[1], metaspaceMatch[2]) < MIN_METASPACE_MB) {
      value = value.replace(
        /-XX:MaxMetaspaceSize=\d+[kKmMgG]/,
        `-XX:MaxMetaspaceSize=${MIN_METASPACE_MB}m`,
      );
    }
  } else {
    value = `${value} -XX:MaxMetaspaceSize=${MIN_METASPACE_MB}m`.trim();
  }

  if (/-Dfile\.encoding=\S+/.test(value)) {
    value = value.replace(/-Dfile\.encoding=\S+/, REQUIRED_ENCODING);
  } else {
    value = `${value} ${REQUIRED_ENCODING}`.trim();
  }

  return value.replace(/\s+/g, ' ').trim();
}

function setGradleProperty(props, key, value) {
  const existing = props.find(
    (item) => item.type === 'property' && item.key === key,
  );
  if (existing) {
    existing.value = value;
  } else {
    props.push({ type: 'property', key, value });
  }
}

function ensureTtsQuery(manifest) {
  if (!Array.isArray(manifest.queries)) {
    manifest.queries = [];
  }

  for (const queryBlock of manifest.queries) {
    if (!queryBlock || !Array.isArray(queryBlock.intent)) continue;
    for (const intent of queryBlock.intent) {
      if (!intent || !Array.isArray(intent.action)) continue;
      if (intent.action.some((a) => a?.$?.['android:name'] === TTS_SERVICE_ACTION)) {
        return;
      }
    }
  }

  const ttsIntent = {
    action: [{ $: { 'android:name': TTS_SERVICE_ACTION } }],
  };

  if (manifest.queries.length > 0 && manifest.queries[0] && typeof manifest.queries[0] === 'object') {
    if (!Array.isArray(manifest.queries[0].intent)) {
      manifest.queries[0].intent = [];
    }
    manifest.queries[0].intent.push(ttsIntent);
  } else {
    manifest.queries.push({ intent: [ttsIntent] });
  }
}

module.exports = function withMobileMonorepo(config) {
  config = withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const jvmEntry = props.find(
      (item) => item.type === 'property' && item.key === 'org.gradle.jvmargs',
    );
    const nextJvmArgs = normalizeJvmArgs(jvmEntry ? jvmEntry.value : '');
    setGradleProperty(props, 'org.gradle.jvmargs', nextJvmArgs);
    setGradleProperty(props, 'android.useAndroidX', 'true');

    const archEntry = props.find(
      (item) => item.type === 'property' && item.key === 'reactNativeArchitectures',
    );
    if (!archEntry) {
      props.push({
        type: 'property',
        key: 'reactNativeArchitectures',
        value: OPTIMIZED_64BIT_ABIS,
      });
    } else if (archEntry.value.replace(/\s+/g, '') === DEFAULT_FOUR_ABIS) {
      archEntry.value = OPTIMIZED_64BIT_ABIS;
    }

    return cfg;
  });

  config = withAndroidManifest(config, (cfg) => {
    ensureTtsQuery(cfg.modResults.manifest);
    return cfg;
  });

  return config;
};
