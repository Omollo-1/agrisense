const { getDefaultConfig } = require("expo/metro-config");

// Expo's default config understands npm workspaces. All workspaces pin the same React version
// (19.3.0) and npm hoists a single copy, so no extra resolver tricks are needed.
module.exports = getDefaultConfig(__dirname);
