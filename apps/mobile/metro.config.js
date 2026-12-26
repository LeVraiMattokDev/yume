const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");

// The workspace is found by Expo: `@yume/protocol` and the shared parts of `@yume/desktop` are read from their sources.
const config = getDefaultConfig(__dirname);

// `@xterm/headless` names a `module` file that is not in the package. Metro on the web follows that field.
const xterm = path.join(path.dirname(require.resolve("@xterm/headless/package.json")), "lib-headless/xterm-headless.js");
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "@xterm/headless") return { type: "sourceFile", filePath: xterm };
  return (resolveRequest ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
