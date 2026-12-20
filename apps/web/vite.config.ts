import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

/** The app's version, shown next to the download: read from the desktop package, so it never drifts. */
const version = (JSON.parse(readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8")) as { version: string }).version;

/**
 * The site's public address (`SITE_URL=https://yume.example.com pnpm build`). Social networks need
 * absolute image URLs: with it, the cards and the canonical link point there; without it, they stay
 * relative so the build still works anywhere.
 */
const site = (process.env.SITE_URL ?? "").trim().replace(/\/+$/, "");

function siteMeta(): Plugin {
  return {
    name: "yume-site-meta",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        const out = html.replaceAll("%YUME_VERSION%", version).replaceAll("%YUME_SITE%", site ? `${site}/` : "./");
        if (!site) return out;
        return {
          html: out,
          tags: [
            { tag: "link", attrs: { rel: "canonical", href: `${site}/` }, injectTo: "head" },
            { tag: "meta", attrs: { property: "og:url", content: `${site}/` }, injectTo: "head" },
          ],
        };
      },
    },
  };
}

export default defineConfig({
  // Relative URLs: the same build serves from a domain root or a sub path (GitHub Pages project sites).
  base: "./",
  plugins: [tailwindcss(), siteMeta()],
  build: {
    target: "es2022",
    // Keep every image a file of its own, cached apart from the page.
    assetsInlineLimit: 0,
  },
});
