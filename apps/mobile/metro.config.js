const { getDefaultConfig } = require("expo/metro-config");

// The workspace is found by Expo: `@yume/protocol` and the shared parts of `@yume/desktop` are read from their sources.
module.exports = getDefaultConfig(__dirname);
