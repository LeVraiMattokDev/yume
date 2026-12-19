# Yume

<img src="assets/brand/yume-logo-lune-peinte.png" width="96" alt="Logo de Yume : lune blanche peinte sur ciel cobalt" />

Yume (夢, « rêve ») pilote des agents de code depuis une seule interface, en local (Windows, Linux, macOS) ou à distance sur un VPS. Cinq agents sont pris en charge : **Claude Code**, **Codex**, **Gemini CLI**, **Cursor Agent** et **Antigravity**.

![Thread isolé dans son worktree, avec le panneau Git](docs/screenshots/02-thread-diff.png)

## Ce que fait Yume

- **Cinq agents, un seul fil.** Détection automatique des CLI installés, liste des modèles, streaming du texte et des outils, arrêt propre de l'arbre de processus. Chaque thread garde son agent, son modèle et sa session.
- **Modes d'exécution.** « Approbation » (l'agent demande avant d'éditer ou de lancer une commande, carte Autoriser/Refuser dans le fil), « Éditions » (éditions acceptées, le reste encadré) et « Accès complet ».
- **Worktrees git par thread.** À la création, tu choisis entre la racine du projet et un worktree isolé sur sa propre branche (`yume/<titre>-<id>`). Le panneau Git montre la branche, les fichiers ajoutés/modifiés/supprimés et un diff lisible, rafraîchi en direct après chaque édition de l'agent.
- **Terminal intégré.** Un shell par thread côté daemon (node-pty, repli sur des pipes), affiché avec xterm.js. Il survit à la fermeture du panneau et reprend son historique.
- **MCP natif.**
  - *Client* : ajoute, active, teste des serveurs stdio ou HTTP et consulte leurs outils. Les serveurs actifs sont injectés à chaque tour dans Claude Code, Codex et Gemini CLI.
  - *Serveur* : le daemon expose lui-même un serveur MCP (`/mcp`) pour qu'un assistant externe liste les projets et threads, lance un thread, lui écrive et lise la réponse.
- **Pièces jointes.** Images et fichiers glissés dans le composeur, transmis à l'agent (images natives pour Claude Code et Codex, `@chemin` pour Gemini CLI, chemins listés dans le prompt sinon).
- **Gestion des threads.** Recherche (`Ctrl K`), renommage, clôture et réouverture, sous-threads créés par un agent via MCP.
- **Thème Crépuscule.** Le même ciel peint, à la tombée de la nuit.

| | |
| --- | --- |
| ![Accueil](docs/screenshots/01-accueil.png) | ![Terminal intégré](docs/screenshots/03-terminal.png) |
| ![Serveurs MCP](docs/screenshots/04-mcp.png) | ![Sélecteur d'agents](docs/screenshots/05-selecteur-agents.png) |
| ![Carte d'approbation](docs/screenshots/06-approbation.png) | ![Thème Crépuscule](docs/screenshots/08-crepuscule.png) |
| ![Streaming en direct](docs/screenshots/07-streaming.png) | ![App Tauri native](docs/screenshots/10-app-tauri-native.png) |

## Démarrer

Prérequis : Node 22.12+, pnpm 10, et pour l'app desktop Rust + les prérequis Tauri v2 de ta plateforme. Au moins un agent installé et connecté (`claude`, `codex`, `gemini`, `cursor-agent` ou `agy`).

```bash
pnpm install
pnpm dev:daemon        # daemon local sur ws://127.0.0.1:7420/ws
pnpm dev:ui            # UI dans le navigateur : http://localhost:1420
pnpm tauri dev         # ou l'app desktop Tauri
```

Le daemon écrit `~/.yume/daemon.json` (adresse + jeton) ; l'app Tauri et le serveur Vite le lisent pour se connecter sans saisie. **L'app Tauri lance elle-même le daemon local** s'il ne répond pas : en paquet, elle utilise le daemon embarqué (`resources/daemon/yume-daemon.mjs`, exécuté par `node`) ; en développement, `pnpm --filter @yume/daemon start`.

Données de démonstration (provider « Rêve », sans quota) : `pnpm --filter @yume/daemon seed:demo`.

## Daemon distant (VPS)

```bash
YUME_DATA_DIR=/srv/yume pnpm --filter @yume/daemon start --remote --allow-origin https://ton-domaine
```

En mode distant le daemon écoute sur `0.0.0.0`. Place-le derrière TLS (Caddy, Tailscale…) puis, depuis l'écran de connexion de l'app, saisis `wss://…/ws` et le jeton de `/srv/yume/token`.

## Brancher un assistant sur Yume (MCP)

L'écran « Serveurs MCP » affiche l'adresse, le jeton et la configuration à copier :

```json
{ "mcpServers": { "yume": { "type": "http", "url": "http://127.0.0.1:7420/mcp", "headers": { "Authorization": "Bearer <jeton>" } } } }
```

Outils exposés : `list_projects`, `list_threads`, `list_providers`, `create_thread`, `send_message` (attend la réponse, avec délai), `read_thread`, `interrupt_thread`.

## Variables d'environnement

| Variable | Rôle |
| --- | --- |
| `YUME_DATA_DIR` | Dossier des données (défaut `~/.yume`) : base SQLite, jeton, worktrees, pièces jointes |
| `YUME_PORT`, `YUME_HOST`, `YUME_MODE` | Écoute du daemon (défaut `127.0.0.1:7420`, `local`) |
| `YUME_HOSTNAME` | Nom de machine affiché dans l'UI |
| `YUME_SHELL` | Shell du terminal intégré (défaut `$SHELL`, `pwsh`/`powershell.exe` sous Windows) |
| `YUME_NO_AGENT_MCP=1` | Ne pas donner le serveur MCP de Yume aux agents (plus d'approbation interactive pour Claude Code) |
| `YUME_CLAUDE_BIN`, `YUME_CODEX_BIN`, `YUME_GEMINI_BIN`, `YUME_CURSOR_BIN`, `YUME_AGY_BIN` | Chemin d'un CLI d'agent |
| `YUME_CODEX_SANDBOX` | Force la sandbox Codex, quel que soit le mode |
| `YUME_DAEMON_COMMAND` | (app Tauri) commande de lancement du daemon local |

## Commandes utiles

| Commande | Rôle |
| --- | --- |
| `pnpm -r test` | Tests du daemon : parseurs des 5 agents, tour complet WebSocket, approbations, worktrees, terminal, serveur MCP |
| `pnpm -r typecheck` | Vérification TypeScript de tous les paquets |
| `pnpm -r build` | Build de l'UI et bundle du daemon (`packages/daemon/dist/`) |
| `pnpm screenshots` | Captures de l'UI dans `docs/screenshots/` (daemon de démo + Vite lancés) |
| `pnpm tauri build` | Paquet desktop avec le daemon embarqué (NSIS/MSI sous Windows, deb/AppImage sous Linux) |

Raccourcis : `Ctrl N` nouveau thread, `Ctrl K` recherche, ``Ctrl ` `` terminal, `Ctrl Maj G` panneau Git, `Échap` ferme le panneau ouvert.

Architecture : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
