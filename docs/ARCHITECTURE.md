# Architecture de Yume V1

```
apps/desktop        Tauri v2 (Rust minimal) + React 19 / Vite / Tailwind v4
packages/ui         Design system « ciel bleu peint » : tokens, ciel et nuages SVG, primitives
packages/protocol   Types et schémas partagés UI ↔ daemon (entités, événements, RPC)
packages/daemon     Moteur Node : SQLite/Drizzle, WebSocket, providers d'agents, client MCP
```

## Principe

L'UI ne parle jamais aux CLI. Elle parle au **daemon** par un seul WebSocket ; le daemon lance les agents, normalise leur sortie, persiste tout dans SQLite et diffuse des événements. Le même daemon sert l'app Windows, un navigateur local ou un client distant (VPS).

```
 UI (Tauri / navigateur / mobile)
        │  wss + jeton
        ▼
 daemon ── SQLite (projets, threads, messages, événements, serveurs MCP)
   ├── providers ── claude -p --output-format stream-json …
   │              └ codex exec --json …
   └── MCP ──────── serveurs stdio / HTTP (SDK officiel)
```

## Protocole (`packages/protocol`)

- Trames : `auth` (jeton, obligatoire en premier, 5 s max) → `hello` ; puis `req`/`res` (RPC typé, paramètres validés par zod) et `evt` (événements).
- Événements normalisés : `message.created`, `message.delta` (texte en streaming), `message.part` (outil, état), `message.completed`, `turn.started/completed/failed`, `thread.updated`, `terminal.output`, `mcp.updated`.
- `applyMessageEvent()` reconstruit les messages à partir du flux ; un test vérifie que le résultat est identique à ce que le daemon persiste.
- Les événements de flux ne partent qu'aux clients abonnés au thread (`threads.subscribe`), ce qui garde le mobile léger.

## Providers (`packages/daemon/src/providers`)

- `ProviderAdapter` : `detect()`, `listModels()`, `runTurn(ctx)`. Le provider émet un petit vocabulaire (`text.delta`, `tool.start`, `tool.end`, `session`, `usage`…) que `TurnRunner` transforme en messages et événements.
- `CliProvider` : base des agents en mode headless JSON. Ajouter un agent = arguments + parseur de lignes. Gemini, Cursor et Antigravity sont déclarés « bientôt ».
- Claude Code : `claude -p --output-format stream-json --verbose --include-partial-messages`, reprise par `--resume <session>`.
- Codex : `codex exec --json`, reprise par `codex exec resume <thread>` ; les modèles sont lus dans `~/.codex/models_cache.json`.
- Lancement : mode **pipe** par défaut (stdin/stdout séparés, robuste pour le JSON, sans reflow ConPTY sous Windows) ; mode **pty** via `node-pty` (`--pty`) pour les CLI interactifs et le futur panneau xterm.js.
- Résolution des exécutables compatible Windows (`PATHEXT`, `cross-spawn` pour les `.cmd`).
- Provider « Rêve » (démo) : simule un agent, pour développer l'UI sans quota.

## MCP

`McpManager` connecte les serveurs déclarés (stdio ou Streamable HTTP) avec `@modelcontextprotocol/client` v2, liste leurs outils et peut les appeler (`mcp.*` en RPC). Étape suivante : injecter ces serveurs dans chaque provider (`--mcp-config` pour Claude Code, `mcp_servers` pour Codex) et les rendre visibles dans l'UI.

## Sécurité

- Jeton aléatoire de 256 bits dans `~/.yume/token` (0600), comparaison à temps constant.
- Local : écoute sur `127.0.0.1`. Distant : `--remote`, à placer derrière TLS.
- Origines navigateur filtrées (Tauri, Vite local, `--allow-origin`) ; les clients natifs sans `Origin` doivent quand même présenter le jeton.
- Claude Code tourne par défaut en `--permission-mode acceptEdits` et Codex en sandbox `workspace-write` (variables `YUME_CLAUDE_PERMISSION_MODE`, `YUME_CODEX_SANDBOX`).

## Design system (`packages/ui`)

- Couleurs : ciel `#2b62c4`, zénith `#1d4a9f`, nuage `#f7f9fd`, ombre de nuage `#d6e1f2`, encre `#0d1f47`. Une seule couleur chaude, la lueur `#f5c25a`, réservée à « en cours ».
- Typographie : Figtree (interface), JetBrains Mono (code et chemins), embarquées (fonctionne hors ligne).
- Matière : ciel et nuages en SVG (bruit + déplacement pour le bord sec du pinceau, grain mat). Rendus une fois, sans animation continue.
- Ombres « encre » : nettes, bleu nuit, toujours vers le bas, comme les objets en suspension des affiches de référence.
- Hiérarchie des rayons : puce 8 px, contrôle 14 px, bulle 20 px, panneau 28 px.
- Le ciel est l'ambiance ; le travail se lit sur le « papier nuage » (panneau du thread). Accueil et connexion laissent beaucoup de ciel vide.
