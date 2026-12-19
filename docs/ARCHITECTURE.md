# Architecture de Yume

```
apps/desktop        Tauri v2 (Rust minimal) + React 19 / Vite / Tailwind v4
packages/ui         Design system « ciel bleu peint » : tokens, ciel et nuages SVG, primitives
packages/protocol   Types et schémas partagés UI ↔ daemon (entités, événements, RPC)
packages/daemon     Moteur Node : SQLite/Drizzle, WebSocket, agents, git, terminal, MCP client et serveur
```

## Principe

L'UI ne parle jamais aux CLI. Elle parle au **daemon** par un seul WebSocket ; le daemon lance les agents, normalise leur sortie, persiste tout dans SQLite et diffuse des événements. Le même daemon sert l'app desktop, un navigateur local ou un client distant (VPS).

```
 UI (Tauri / navigateur)              assistant externe
        │  wss + jeton                       │  HTTP + Bearer
        ▼                                    ▼
 daemon ──────────────────────────────── /mcp (serveur MCP de Yume)
   ├── SQLite (projets, threads, messages, serveurs MCP)
   ├── providers ── claude · codex · gemini · cursor-agent · agy
   ├── git ──────── worktrees, statut, diff
   ├── terminal ─── un shell par thread (node-pty ou pipes)
   └── MCP client ─ serveurs stdio / HTTP déclarés par l'utilisateur
```

## Protocole (`packages/protocol`)

- Trames : `auth` (jeton, obligatoire en premier, 5 s max) → `hello` ; puis `req`/`res` (RPC typé, paramètres validés par zod) et `evt`.
- Événements de message : `message.created`, `message.delta`, `message.part` (outil, approbation, avec catégorie et diff), `message.completed`, `turn.started/completed/failed`, `thread.updated`.
- Événements propres à un thread, envoyés aux seuls abonnés (`threads.subscribe`) : flux de message, `terminal.data`, `terminal.exit`, `git.changed`.
- RPC ajoutés en phase 2 : `threads.settle`, `approvals.respond`, `git.status`, `git.diff`, `terminal.open/write/resize/close`, `mcp.update`.

## Agents (`packages/daemon/src/providers`)

`ProviderAdapter` : `detect()`, `listModels()`, `runTurn(ctx)`. Le `TurnContext` porte le mode, les serveurs MCP actifs, les pièces jointes, l'accès au serveur MCP de Yume, un dossier temporaire et `requestApproval()`. L'agent émet un petit vocabulaire (`text.delta`, `tool.start`, `tool.end`, `session`, `usage`…) que `TurnRunner` transforme en messages.

| Agent | Commande | Reprise | MCP injecté | Approbation interactive | Pièces jointes |
| --- | --- | --- | --- | --- | --- |
| Claude Code | `claude -p --output-format stream-json --input-format stream-json` | `--resume` | `--mcp-config` (fichier par tour) | oui, `--permission-prompt-tool mcp__yume__approval_prompt` | images en base64, fichiers par chemin |
| Codex | `codex exec --json -` | `exec resume` | `-c mcp_servers.<nom>.*` | non (le mode approbation est en lecture seule) | images par `-i`, fichiers par chemin |
| Gemini CLI | `gemini --output-format stream-json --approval-mode …` | `--resume` | `GEMINI_CLI_SYSTEM_SETTINGS_PATH` (réglages système fusionnés) | non | `@chemin` |
| Cursor Agent | `cursor-agent -p --output-format stream-json --stream-partial-output` | `--resume` | non (config `.cursor/mcp.json`) | non (`--mode plan` en mode approbation) | chemins listés dans le prompt |
| Antigravity | `agy -p "" --output-format stream-json --input-format stream-json` | `--conversation` | non (config globale `agy mcp`) | non (`--mode plan` en mode approbation) | chemins listés dans le prompt |

Correspondance des modes :

| Mode Yume | Claude Code | Codex (sandbox) | Gemini | Cursor | Antigravity |
| --- | --- | --- | --- | --- | --- |
| Approbation | `default` + outil d'approbation | `read-only` | `default` | `--mode plan` | `--mode plan` |
| Éditions | `acceptEdits` | `workspace-write` | `auto_edit` | (défaut) | `--mode accept-edits` |
| Accès complet | `--dangerously-skip-permissions` | `danger-full-access` | `yolo` | `--force --approve-mcps` | `--mode auto --dangerously-skip-permissions` |

- `classifyTool()` range chaque appel d'outil (lecture, recherche, commande, édition, web, MCP, sous-agent…) et calcule un diff unifié pour les éditions ; les chemins sont affichés relativement au dossier du thread.
- Lancement : mode **pipe** par défaut (JSON robuste, sans reflow ConPTY sous Windows), **pty** en option. Résolution des exécutables compatible Windows (`PATHEXT`, `cross-spawn`), arrêt de tout l'arbre (`taskkill /T` ou groupe de processus).
- Gemini CLI et Cursor Agent suivent leur documentation officielle et sont couverts par des tests de parseur ; ils n'ont pas encore été testés en vrai sur la machine de développement.
- Provider « Rêve » (démo) : simule lecture, commande, édition et approbation, pour développer l'UI sans quota.

## Approbations

En mode « Approbation », Claude Code demande l'accord à l'outil MCP `approval_prompt` du serveur de Yume. L'appel porte l'en-tête `x-yume-thread`, ce qui permet à `TurnRunner.requestApproval()` d'ajouter une carte au message en cours et d'attendre `approvals.respond`. Si le tour est interrompu, les demandes en attente sont refusées (« expirée »).

## Worktrees et Git (`src/git.ts`)

- Création : `git worktree add -b yume/<titre>-<id6> <data>/worktrees/<projet>/<branche> HEAD`. Le thread garde `worktree { path, branch, baseRef }` et son `cwd` pointe dans le worktree.
- Clôture (`threads.settle`) : arrête le tour et le terminal, archive le thread et, si demandé, retire le dossier du worktree (la branche est conservée).
- Statut : `git status --porcelain=v2 -z` + `git diff --numstat -z HEAD` ; diff contre `HEAD`, fichiers non suivis comparés à `/dev/null`.
- `git.changed` est publié après chaque outil d'édition ou de commande et en fin de tour ; le panneau se rafraîchit aussi toutes les 4 s.

## Terminal (`src/terminal.ts`)

Un shell par thread, lancé dans le `cwd` du thread (`YUME_SHELL` ou le shell de la machine). Il survit à la fermeture du panneau ; à la réouverture, le daemon renvoie les 256 derniers Ko. Sans node-pty, repli sur des pipes avec écho local et `Ctrl C` transmis aux processus enfants.

## MCP

- **Client** (`src/mcp/manager.ts`) : connecte les serveurs déclarés (stdio ou Streamable HTTP) avec `@modelcontextprotocol/client` v2, liste leurs outils, les teste. Les serveurs actifs sont transmis aux agents qui savent les recevoir.
- **Serveur** (`src/mcp/yume-server.ts`) : Streamable HTTP sans état sur `/mcp`, `Authorization: Bearer <jeton du daemon>`. Outils : `list_projects`, `list_threads`, `list_providers`, `create_thread`, `send_message`, `read_thread`, `interrupt_thread`, et `approval_prompt` (réservé aux agents). Un agent qui crée un thread via MCP en fait un sous-thread du sien.

## App desktop (Tauri v2)

- `ensure_local_daemon` : si `/health` ne répond pas, lance le daemon détaché (`YUME_DAEMON_COMMAND`, sinon le daemon embarqué avec `node`, sinon le dépôt en développement), journal dans `~/.yume/daemon.log`, attente jusqu'à 15 s.
- Le daemon est empaqueté par `pnpm --filter @yume/daemon bundle` (esbuild, un seul fichier + modules natifs de la plateforme courante : better-sqlite3, node-pty). Il faut donc construire l'app sur chaque OS cible.
- Les panneaux lourds (terminal, MCP) sont chargés à la demande.

## Sécurité

- Jeton aléatoire de 256 bits dans `~/.yume/token` (0600), comparaison à temps constant, exigé sur le WebSocket comme sur `/mcp`.
- Local : écoute sur `127.0.0.1`. Distant : `--remote`, à placer derrière TLS.
- Origines navigateur filtrées (Tauri, Vite local, `--allow-origin`).
- Aucune configuration globale des agents n'est modifiée : les serveurs MCP passent par des fichiers temporaires propres au tour.

## Design system (`packages/ui`)

- Couleurs : ciel `#2b62c4`, zénith `#1d4a9f`, nuage `#f7f9fd`, ombre de nuage `#d6e1f2`, encre `#0d1f47`. Une seule couleur chaude, la lueur `#f5c25a`, réservée à « en cours » et aux demandes d'accord.
- Thème **Crépuscule** (`data-theme="dusk"`) : ciel de nuit gouaché, papier bleu nuit, mêmes formes, pas de néon.
- Typographie : Figtree (interface), JetBrains Mono (code et chemins), embarquées.
- Matière : ciel et nuages en SVG (bruit + déplacement pour le bord sec du pinceau, grain mat), rendus une fois, sans animation continue.
- Ombres « encre » nettes, bleu nuit, vers le bas. Rayons : puce 8 px, contrôle 14 px, bulle 20 px, panneau 28 px.
- Les menus (agent, mode) sont des popovers en portail, placés au-dessus ou en dessous selon la place, pour ne jamais masquer le fil.

## Captures d'écran

`pnpm screenshots` suppose le daemon de démo et Vite lancés. Pour des captures neutres, lance le daemon avec `YUME_HOSTNAME=yume-local` et un `HOME` de démonstration contenant `~/projets/yume`, puis `pnpm --filter @yume/daemon seed:demo`.
