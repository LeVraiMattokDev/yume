# Yume

<img src="assets/brand/yume-logo-lune-peinte.png" width="96" alt="Logo de Yume : lune blanche peinte sur ciel cobalt" />

Yume (夢, « rêve ») pilote des agents de code (Claude Code, Codex, puis Gemini, Cursor, Antigravity…) depuis une seule interface, en local sur Windows ou à distance sur un VPS.

## Démarrer

Prérequis : Node 22.12+, pnpm 10, et pour l'app desktop Rust + les prérequis Tauri v2 de ta plateforme.

```bash
pnpm install
pnpm dev:daemon        # daemon local sur ws://127.0.0.1:7420/ws
pnpm dev:ui            # UI dans le navigateur : http://localhost:1420
pnpm tauri dev         # ou l'app desktop Tauri
```

Le daemon écrit `~/.yume/daemon.json` (adresse + jeton) ; l'app Tauri et le serveur Vite le lisent pour se connecter sans saisie.

Données de démonstration (provider « Rêve », sans quota) : `pnpm --filter @yume/daemon seed:demo`.

## Daemon distant (VPS)

```bash
YUME_DATA_DIR=/srv/yume pnpm --filter @yume/daemon start --remote --allow-origin https://ton-domaine
```

En mode distant le daemon écoute sur `0.0.0.0`. Place-le derrière TLS (Caddy, Tailscale…) et connecte l'app avec `wss://…/ws` et le jeton de `/srv/yume/token`.

## Commandes utiles

| Commande | Rôle |
| --- | --- |
| `pnpm test` | Tests du daemon (parseurs Claude/Codex, tour complet WebSocket, pty) |
| `pnpm typecheck` | Vérification TypeScript de tous les paquets |
| `pnpm screenshots` | Captures de l'UI dans `docs/screenshots/` (daemon + Vite lancés) |
| `pnpm tauri build` | Paquet desktop (NSIS/MSI sous Windows, deb/AppImage sous Linux) |

Architecture : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
