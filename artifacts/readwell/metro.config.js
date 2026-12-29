const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = fs.realpathSync(__dirname);
const config = getDefaultConfig(projectRoot);
config.projectRoot = projectRoot;

const workspaceRoot = fs.realpathSync(path.resolve(projectRoot, '../..'));
const existingWatchFolders = Array.isArray(config.watchFolders) ? config.watchFolders : [];
const normalizedFolders = existingWatchFolders.map((folder) => {
  try {
    return fs.realpathSync(folder);
  } catch {
    return folder;
  }
});
if (!normalizedFolders.includes(workspaceRoot)) {
  normalizedFolders.push(workspaceRoot);
}
config.watchFolders = Array.from(new Set(normalizedFolders));

config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// Some pnpm packages (multer, expo-document-picker, etc.) create ephemeral
// _tmp_* directories inside their own package folder during or after install.
// Metro's FallbackWatcher tries to watch these and crashes with ENOENT when
// the directory has already been cleaned up. Block every path matching the
// _tmp_* pattern across the entire node_modules tree.
const extra = /node_modules[/\\][^/\\]*_tmp_\d+/;

const existing = config.resolver.blockList;
if (!existing) {
  config.resolver.blockList = extra;
} else if (Array.isArray(existing)) {
  config.resolver.blockList = [...existing, extra];
} else {
  config.resolver.blockList = [existing, extra];
}

module.exports = config;
