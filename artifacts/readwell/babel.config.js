const path = require('path');

function resolveExpoPreset() {
  try {
    const expoPkgDir = path.dirname(require.resolve('expo/package.json'));
    return require.resolve('babel-preset-expo', { paths: [__dirname, expoPkgDir] });
  } catch {
    return 'babel-preset-expo';
  }
}

module.exports = function (api) {
  api.cache(true);
  return {
    presets: [[resolveExpoPreset(), { unstable_transformImportMeta: true }]],
  };
};
