import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * In browser development (outside Tauri), the Vite server exposes the local daemon's connection
 * file (~/.yume/daemon.json) so the UI connects without manual input.
 * Never included in the production build.
 */
function yumeDevConnection(): Plugin {
  return {
    name: "yume-dev-connection",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__yume/daemon.json", (_req, res) => {
        const dataDir = process.env.YUME_DATA_DIR ?? join(homedir(), ".yume");
        try {
          res.setHeader("content-type", "application/json");
          res.setHeader("cache-control", "no-store");
          res.end(readFileSync(join(dataDir, "daemon.json"), "utf8"));
        } catch {
          res.statusCode = 404;
          res.end("{}");
        }
      });
    },
  };
}

/** Loaded on demand, but shown while the computer cannot be reached: a phone keeps them from the start. */
const OFFLINE = /\/(PairScreen\.tsx|i18n\/(fr|de|es)\.ts)$/;

/**
 * Writes `sw.js` for the app the daemon serves to phones: it keeps the page, the scripts and the styles.
 * A build with other files is another version, which drops what the last one kept.
 */
function yumeServiceWorker(): Plugin {
  return {
    name: "yume-service-worker",
    apply: "build",
    generateBundle(_, bundle) {
      const files = new Set<string>();
      const queue: string[] = [];
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk" && (item.isEntry || OFFLINE.test(item.facadeModuleId ?? ""))) {
          queue.push(item.fileName);
        } else if (item.type === "asset" && /\.css$/.test(item.fileName) && !/TerminalPanel[^/]*\.css$/.test(item.fileName)) {
          files.add(item.fileName);
        }
      }
      // With all they import, or the shell would not start.
      while (queue.length) {
        const name = queue.pop()!;
        if (files.has(name)) continue;
        const item = bundle[name];
        if (!item || item.type !== "chunk") continue;
        files.add(name);
        for (const imported of item.imports) {
          if (/\.js$/.test(imported) && !files.has(imported) && imported in bundle) queue.push(imported);
        }
      }
      const shell = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/moon.webp", ...[...files].sort().map((file) => `/${file}`)];
      const source = readFileSync(new URL("./pwa/service-worker.js", import.meta.url), "utf8");
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: source.replace("__VERSION__", createHash("sha256").update(shell.join()).digest("hex").slice(0, 12)).replace("__SHELL__", JSON.stringify(shell)),
      });
    },
  };
}

const host = process.env.TAURI_DEV_HOST;
const appVersion = (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }).version;

export default defineConfig({
  plugins: [react(), tailwindcss(), yumeDevConnection(), yumeServiceWorker()],
  // The demo has its own home, ports and daemon. Keep its dev server lock and optimized modules there too.
  cacheDir: process.env.YUME_DEMO_PROJECT ? join(homedir(), ".cache", "yume-demo-vite") : undefined,
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari14",
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    rolldownOptions: {
      output: {
        // React and the Markdown pipeline rarely change: separate chunks, cached across releases.
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 20 },
            {
              name: "markdown",
              test: /node_modules[\\/](react-markdown|remark-|rehype-|micromark|mdast-|hast-|unist-|unified|vfile|property-information|space-separated|comma-separated|decode-named|character-|html-url|devlop|bail|trough|zwitch|ccount|longest-streak|markdown-table|escape-string|estree-|style-to|inline-style|is-plain-obj|trim-lines|extend)/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
