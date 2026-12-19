/**
 * Construit le daemon autonome embarqué dans l'app Tauri :
 *   dist/yume-daemon.mjs       (tout le JS, bundlé par esbuild)
 *   dist/node_modules/…        (modules natifs : better-sqlite3, node-pty, pour la plateforme courante)
 * Lancement : node dist/yume-daemon.mjs [--remote] (Node 22 ou plus).
 * Les binaires natifs dépendent de la plateforme : construire sur chaque OS cible (Windows, Linux).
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
  target: "node22",
  external: [...NATIVE, "bufferutil", "utf-8-validate"],
  // Les dépendances CommonJS bundlées en ESM ont besoin de require/__dirname.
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
  logLevel: "warning",
});

// Modules natifs : uniquement ce qui sert à l'exécution (pas les sources C++ ni les autres plateformes).
const requireFromDaemon = createRequire(join(root, "package.json"));
const copied = new Set();

function packageDir(name, from) {
  const req = createRequire(join(from, "package.json"));
  return dirname(realpathSync(req.resolve(`${name}/package.json`)));
}

function copyPackage(name, from, keep) {
  if (copied.has(name)) return;
  copied.add(name);
  const src = packageDir(name, from);
  const dest = join(out, "node_modules", name);
  mkdirSync(dest, { recursive: true });
  for (const entry of keep) {
    const p = join(src, entry);
    if (existsSync(p)) cpSync(p, join(dest, entry), { recursive: true, dereference: true });
  }
  const pkg = JSON.parse(readFileSync(join(src, "package.json"), "utf8"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (dep === "prebuild-install" || dep === "node-addon-api") continue; // outils de compilation
    copyPackage(dep, src, ["package.json", "index.js", "bindings.js", "lib", "dist", "LICENSE"]);
  }
}

const platformPrebuild = `prebuilds/${process.platform}-${process.arch}`;
copyPackage("better-sqlite3", dirname(requireFromDaemon.resolve("better-sqlite3/package.json")), ["package.json", "lib", "build/Release/better_sqlite3.node", "LICENSE"]);
copyPackage("node-pty", dirname(requireFromDaemon.resolve("node-pty/package.json")), ["package.json", "lib", "build/Release", platformPrebuild, "LICENSE"]);

writeFileSync(join(out, "package.json"), JSON.stringify({ name: "yume-daemon", private: true, type: "module", main: "yume-daemon.mjs" }, null, 2) + "\n");

const size = (p) => (statSync(p).size / 1024 / 1024).toFixed(1);
console.log(`[bundle] dist/yume-daemon.mjs (${size(join(out, "yume-daemon.mjs"))} Mo) + ${[...copied].join(", ")}`);
