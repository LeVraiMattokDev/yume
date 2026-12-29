/**
 * Builds the standalone daemon embedded in the Tauri app:
 *   dist/yume-daemon.mjs       (all the JS, bundled by esbuild)
 *   dist/review-worker.mjs     (the review of designs, which runs in a thread of its own)
 *   dist/library/...           (the design guide and its examples, read by agents)
 *   dist/web/...               (the app as built by apps/desktop, served to phones and browsers)
 *   dist/node_modules/...      (native modules: better-sqlite3, node-pty, for the current platform)
 * Run: node dist/yume-daemon.mjs [--remote] (Node 24 or later).
 * Native binaries are platform-specific: build on each target OS (Windows, Linux).
 * With YUME_BUNDLE_NODE=1, the Node running this script is copied to dist/ as well, so the
 * installed app needs no Node on the machine and the native modules always match its ABI.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const out = join(root, "dist");
const NATIVE = ["better-sqlite3", "node-pty"];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, "src/main.ts")],
  outfile: join(out, "yume-daemon.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: [...NATIVE, "bufferutil", "utf-8-validate"],
  // CommonJS dependencies bundled as ESM need require/__dirname.
  banner: {
    js: [
      'import { createRequire as __yumeCreateRequire } from "node:module";',
      'import { fileURLToPath as __yumeFileURLToPath } from "node:url";',
      'import { dirname as __yumeDirname } from "node:path";',
      "const require = __yumeCreateRequire(import.meta.url);",
      "const __filename = __yumeFileURLToPath(import.meta.url);",
      "const __dirname = __yumeDirname(__filename);",
    ].join("\n"),
  },
  legalComments: "none",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});

await build({
  entryPoints: [join(root, "src/design/review-worker.ts")],
  outfile: join(out, "review-worker.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  legalComments: "none",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});

cpSync(join(root, "src/design/library"), join(out, "library"), { recursive: true });

// The app served to phones: built first, as a dependency of this package.
const app = resolve(root, "../../apps/desktop/dist");
if (existsSync(join(app, "index.html"))) cpSync(app, join(out, "web"), { recursive: true });
else console.warn("[bundle] apps/desktop/dist is missing: this daemon will not serve the app");

// Native modules: only what is needed at runtime (no C++ sources, no other platforms).
const requireFromDaemon = createRequire(join(root, "package.json"));
const copied = new Set();

function packageDir(name, from) {
  const req = createRequire(join(from, "package.json"));
  return dirname(realpathSync(req.resolve(`${name}/package.json`)));
}

const SKIP_NATIVE_FILE = /\.(?:test\.js|test\.mjs|d\.ts|map)$/;

function copyPackage(name, from, keep) {
  if (copied.has(name)) return;
  copied.add(name);
  const src = packageDir(name, from);
  const dest = join(out, "node_modules", name);
  mkdirSync(dest, { recursive: true });
  for (const entry of keep) {
    const p = join(src, entry);
    if (existsSync(p)) {
      cpSync(p, join(dest, entry), {
        recursive: true,
        dereference: true,
        filter: (file) => !SKIP_NATIVE_FILE.test(file),
      });
    }
  }
  const pkg = JSON.parse(readFileSync(join(src, "package.json"), "utf8"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (dep === "prebuild-install" || dep === "node-addon-api") continue; // build tools
    copyPackage(dep, src, ["package.json", "index.js", "bindings.js", "lib", "dist", "LICENSE"]);
  }
}

const size = (p) => (statSync(p).size / 1024 / 1024).toFixed(1);

const platformPrebuild = `prebuilds/${process.platform}-${process.arch}`;
copyPackage("better-sqlite3", dirname(requireFromDaemon.resolve("better-sqlite3/package.json")), ["package.json", "lib", `${platformPrebuild}.node`, "LICENSE"]);
copyPackage("node-pty", dirname(requireFromDaemon.resolve("node-pty/package.json")), ["package.json", "lib", "build/Release", platformPrebuild, "LICENSE"]);

if (process.env.YUME_BUNDLE_NODE === "1") {
  const node = join(out, process.platform === "win32" ? "node.exe" : "node");
  cpSync(process.execPath, node);
  console.log(`[bundle] node ${process.version} (${size(node)} MB)`);
}

writeFileSync(join(out, "package.json"), JSON.stringify({ name: "yume-daemon", private: true, type: "module", main: "yume-daemon.mjs" }, null, 2) + "\n");

console.log(`[bundle] dist/yume-daemon.mjs (${size(join(out, "yume-daemon.mjs"))} MB) + ${[...copied].join(", ")}`);
