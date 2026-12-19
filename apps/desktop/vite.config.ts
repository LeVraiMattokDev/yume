import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * En développement navigateur (hors Tauri), le serveur Vite expose le fichier de connexion
 * du daemon local (~/.yume/daemon.json) pour que l'UI s'y connecte sans saisie.
 * Jamais inclus dans le build de production.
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

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss(), yumeDevConnection()],
  clearScreen: false,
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
        // React et la chaîne Markdown changent rarement : chunks séparés, mis en cache entre deux versions.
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
