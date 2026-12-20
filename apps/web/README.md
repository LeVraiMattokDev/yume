# Yume website

The showcase page for Yume: one static page built with Vite, in the app's own art direction. The five painted skies and the design tokens come from the app (`@yume/ui`), the screenshots from `docs/screenshots`, the logo from `assets/brand`.

## Develop

```bash
pnpm install
pnpm --filter @yume/web dev        # http://localhost:5173
```

## Build

```bash
pnpm --filter @yume/web build      # output: apps/web/dist
pnpm --filter @yume/web preview    # serves the build locally
```

`apps/web/dist` is a plain static folder. Its URLs are relative, so it works at a domain root or under a sub path.

Social cards need an absolute image URL. Set the site's address when you build for production:

```bash
SITE_URL=https://yume.example.com pnpm --filter @yume/web build
```

With `SITE_URL`, the Open Graph and Twitter images, `og:url` and the canonical link point there. Without it they stay relative.

## Deploy

| Host | Build command | Output |
| --- | --- | --- |
| Cloudflare Pages | `pnpm --filter @yume/web build` | `apps/web/dist` |
| Vercel | `pnpm --filter @yume/web build` (root directory: the repository) | `apps/web/dist` |
| GitHub Pages | `pnpm --filter @yume/web build`, then upload `apps/web/dist` with `actions/upload-pages-artifact` | `apps/web/dist` |

Add `SITE_URL` to the host's build environment. Node 22.12 or later and pnpm 10, as for the rest of the repository.

## Images

The page uses WebP copies of the app screenshots and small copies of the logo and the skies, committed in `src/assets` and `public`. After new screenshots land in `docs/screenshots`, rebuild them:

```bash
pnpm --filter @yume/web images     # needs Chromium (CHROMIUM_PATH, default /usr/bin/chromium)
```

The script only scales and re-encodes: the logo is never recolored or redrawn.

## Screenshots of the site

```bash
pnpm --filter @yume/web build
pnpm --filter @yume/web screenshots   # into apps/web/screenshots
```

The sky is fixed to the window, as in the app, so a full page capture shows the painting at the top only. The scrolled captures show it mid page.

## Checks

`pnpm --filter @yume/web test` checks the sky choice and its storage, keyboard steps, image alt texts and paths, and that no em dash or en dash slipped into the sources. `typecheck` and `build` run with the rest of the workspace (`pnpm -r ...`).
