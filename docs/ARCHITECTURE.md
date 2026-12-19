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
- RPC ajoutés en phase 2 : `threads.settle`, `approvals.respond`, `approvals.list`, `git.status`, `git.diff`, `terminal.open/write/resize/close`, `mcp.update`, `threads.queue`, `threads.dequeue`, `threads.promote`.
- `threads.send` accepte `delivery` (`now`, `auto`, `queue`, `steer`) et renvoie `{ status: "started", turnId }` ou `{ status: "queued", queueId, position }`. L'événement global `thread.queue` diffuse la file d'un thread.

## Agents (`packages/daemon/src/providers`)

`ProviderAdapter` : `detect()`, `listModels()`, `runTurn(ctx)`. Le `TurnContext` porte le mode, les serveurs MCP actifs, les pièces jointes, l'accès au serveur MCP de Yume, un dossier temporaire et `requestApproval()`. L'agent émet un petit vocabulaire (`text.delta`, `tool.start`, `tool.end`, `session`, `usage`…) que `TurnRunner` transforme en messages.

Chaque CLI est piloté par le protocole le plus riche qu'il propose, détecté à l'exécution en lisant son aide (`--help`) ; sinon Yume retombe sur le mode headless JSON. Un processus par tour, la session de l'agent est reprise au tour suivant.

| Agent | Protocole préféré | Repli headless | Reprise | MCP injecté | Approbation interactive | Images |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code | `claude -p` stream-json (entrée et sortie) | — | `--resume` | `--mcp-config` (fichier par tour) | oui, `--permission-prompt-tool mcp__yume__approval_prompt` | base64 |
| Codex | `codex app-server` (JSON-RPC) | `codex exec --json` | `thread/resume` | `config["mcp_servers.<nom>"]` du thread | oui : commandes, modifications de fichiers, confirmations MCP | `localImage` |
| Gemini CLI | ACP, `gemini --acp` | stream-json | `session/load` | `session/new { mcpServers }` | oui, `session/request_permission` | en ligne si l'agent l'annonce |
| Cursor Agent | ACP, `cursor-agent acp` | stream-json | `session/load` | `session/new { mcpServers }` | oui | en ligne si annoncé |
| Antigravity | ACP, `agy acp` | stream-json | `session/resume` | `session/new { mcpServers }` (stdio et HTTP) | oui | en ligne |

Correspondance des modes :

| Mode Yume | Claude Code | Codex (approbation / sandbox) | Agents ACP (`session/set_mode`) |
| --- | --- | --- | --- |
| Approbation | `default` + outil d'approbation | `untrusted` / `read-only` | `default`, `ask` ou `normal` ; chaque demande devient une carte |
| Éditions | `acceptEdits` | `on-request` / `workspace-write` | `accept-edits`, `acceptEdits`, `auto_edit`… ; Yume accepte seul les éditions |
| Accès complet | `--dangerously-skip-permissions` | `never` / `danger-full-access` | `yolo`, `bypassPermissions`, `auto`… ; Yume accepte tout |

Le premier mode proposé par l'agent dans la liste de candidats est retenu ; le modèle passe par `session/set_model` ou l'option de configuration `model`.

### ACP (`src/providers/acp.ts`)

JSON-RPC 2.0 sur stdio, une ligne par message. Yume se présente sans système de fichiers ni terminal délégués (`fs`, `terminal` à `false`) : l'agent lit et écrit lui-même. Les `session/update` (`agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`, `usage_update`) deviennent des événements Yume ; les diffs ACP (`oldText`/`newText`) sont convertis en diff unifié. Pour `session/request_permission`, Yume répond toujours avec un `optionId` proposé par l'agent, choisi par sa nature (`allow_once`, sinon `allow_always` ; `reject_once`, sinon `reject_always`), ou `cancelled` si le tour est interrompu. Interruption : `session/cancel`, puis arrêt du processus après 5 s.

### Codex app-server (`src/providers/codex-app-server.ts`)

`initialize` → `initialized` → `thread/start` (ou `thread/resume`) avec `cwd`, `model`, `approvalPolicy`, `sandbox` et les serveurs MCP → `turn/start`. Les notifications `item/started|completed`, `item/agentMessage/delta`, `item/reasoning/*Delta`, `turn/plan/updated`, `thread/tokenUsage/updated` alimentent le fil ; `turn/completed` clôt le tour. Les requêtes `item/commandExecution/requestApproval` et `item/fileChange/requestApproval` deviennent des cartes d'approbation (`accept`, `decline`, `cancel`). Interruption : `turn/interrupt`.

### Ce que Yume reprend de T3 Code

L'étude du fonctionnement de T3 Code a guidé ces choix, réécrits ici sans reprendre de code : parler à chaque agent par son protocole serveur plutôt que par sa sortie texte (app-server pour Codex, ACP pour les agents qui le proposent), injecter les serveurs MCP par session au lieu de modifier la configuration de l'utilisateur, faire passer les approbations par les demandes natives de l'agent, et proposer une file d'attente avec redirection (« steer ») quand un message arrive pendant un tour.

- `classifyTool()` range chaque appel d'outil (lecture, recherche, commande, édition, web, MCP, sous-agent…) et calcule un diff unifié pour les éditions ; les chemins sont affichés relativement au dossier du thread.
- Lancement : mode **pipe** par défaut (JSON robuste, sans reflow ConPTY sous Windows), **pty** en option. Résolution des exécutables compatible Windows (`PATHEXT`, `cross-spawn`), arrêt de tout l'arbre (`taskkill /T` ou groupe de processus).
- Antigravity (ACP) et Codex (app-server) sont testés en vrai : approbation, refus, reprise, MCP de Yume, interruption. Gemini CLI et Cursor Agent passent par le même client ACP, couvert par un agent ACP factice ; ils n'ont pas encore été lancés en vrai sur la machine de développement.
- Provider « Rêve » (démo) : simule lecture, commande, édition et approbation, pour développer l'UI sans quota.

## Approbations

Toutes les demandes passent par `TurnRunner.requestApproval()`, qui ajoute une carte au message en cours et attend `approvals.respond` (UI) ou `respond_approval` (MCP). Claude Code demande l'accord à l'outil MCP `approval_prompt` du serveur de Yume (l'appel porte l'en-tête `x-yume-thread`) ; Codex et les agents ACP envoient leurs propres requêtes JSON-RPC. Si le tour est interrompu, les demandes en attente sont refusées (« expirée »).

## File d'attente et redirection (`src/turns.ts`)

Un message envoyé pendant un tour va dans la file du thread (`auto` ou `queue`) ; elle se vide une fois le tour terminé, pas après une interruption ou une erreur. `steer` place le message en tête et interrompt le tour, qui se clôt par « Redirigé par un nouveau message » avant que le message parte. `threads.promote` fait de même pour un message déjà en file, pièces jointes comprises. La file vit en mémoire : elle ne survit pas à un redémarrage du daemon.

## Worktrees et Git (`src/git.ts`)

- Création : `git worktree add -b yume/<titre>-<id6> <data>/worktrees/<projet>/<branche> HEAD`. Le thread garde `worktree { path, branch, baseRef }` et son `cwd` pointe dans le worktree.
- Clôture (`threads.settle`) : arrête le tour et le terminal, archive le thread et, si demandé, retire le dossier du worktree (la branche est conservée).
- Statut : `git status --porcelain=v2 -z` + `git diff --numstat -z HEAD` ; diff contre `HEAD`, fichiers non suivis comparés à `/dev/null`.
- `git.changed` est publié après chaque outil d'édition ou de commande et en fin de tour ; le panneau se rafraîchit aussi toutes les 4 s.

## Terminal (`src/terminal.ts`)

Un shell par thread, lancé dans le `cwd` du thread (`YUME_SHELL` ou le shell de la machine). Il survit à la fermeture du panneau ; à la réouverture, le daemon renvoie les 256 derniers Ko. Sans node-pty, repli sur des pipes avec écho local et `Ctrl C` transmis aux processus enfants.

## MCP

- **Client** (`src/mcp/manager.ts`) : connecte les serveurs déclarés (stdio ou Streamable HTTP) avec `@modelcontextprotocol/client` v2, liste leurs outils, les teste. Les serveurs actifs sont transmis aux agents qui savent les recevoir.
- **Serveur** (`src/mcp/yume-server.ts`) : Streamable HTTP sans état sur `/mcp`, `Authorization: Bearer <jeton du daemon>`. Dix-neuf outils pour un assistant distant (liste dans le README), plus `approval_prompt`, réservé aux agents. Les listes et lectures sont paginées par curseurs opaques ; les attentes (`wait`) sont bornées (90 s par défaut) et renvoient l'état du thread : `running`, `waiting_approval` ou `idle`, la dernière réponse, la file et les demandes d'accord. Un agent qui crée un thread via MCP en fait un sous-thread du sien ; un thread ne peut ni s'attendre, ni se clôturer, ni se rediriger lui-même.
- **Accès distant** : `YUME_PUBLIC_URL` / `--public-url` déclare l'adresse publique (tunnel SSH, Tailscale, Cloudflare, reverse proxy), renvoyée dans `DaemonInfo.publicMcpUrl` et affichée dans l'écran MCP avec des recettes prêtes à copier.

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
- Ciels (`data-theme` sur `<html>`, choisis dans la barre latérale et mémorisés) : **Ciel bleu** (défaut), **Lever du soleil** (`sunrise`, mauve et pêche), **Coucher de soleil** (`sunset`, corail et or), **Crépuscule** (`dusk`, nuit indigo, papier bleu nuit), **Brume** (`mist`, gris bleuté). Chaque ciel redéfinit les mêmes jetons (ciel, nuages, encre, code, ombres, peinture) : même matière gouachée, pas de néon. Le terminal suit le thème.
- Le logo (lune blanche sur disque cobalt) ne change jamais de couleur : il est peint en dur, hors des jetons de thème.
- Typographie : Figtree (interface), JetBrains Mono (code et chemins), embarquées.
- Matière : ciel et nuages en SVG (bruit + déplacement pour le bord sec du pinceau, grain mat), rendus une fois, sans animation continue.
- Ombres « encre » nettes, bleu nuit, vers le bas. Rayons : puce 8 px, contrôle 14 px, bulle 20 px, panneau 28 px.
- Les menus (agent, mode) sont des popovers en portail, placés au-dessus ou en dessous selon la place, pour ne jamais masquer le fil.

## Captures d'écran

`pnpm screenshots` suppose le daemon de démo et Vite lancés. Pour des captures neutres, lance le daemon avec `YUME_HOSTNAME=yume-local` et un `HOME` de démonstration contenant `~/projets/yume`, puis `pnpm --filter @yume/daemon seed:demo`.
