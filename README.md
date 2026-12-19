# Yume

<img src="assets/brand/yume-logo-lune-peinte.png" width="96" alt="Logo de Yume : lune blanche peinte sur ciel cobalt" />

Yume (夢, « rêve ») pilote des agents de code depuis une seule interface, en local (Windows, Linux, macOS) ou à distance sur un VPS. Cinq agents sont pris en charge : **Claude Code**, **Codex**, **Gemini CLI**, **Cursor Agent** et **Antigravity**.

![Thread isolé dans son worktree, avec le panneau Git](docs/screenshots/02-thread-diff.png)

## Ce que fait Yume

- **Cinq agents, un seul fil.** Détection automatique des CLI installés, liste des modèles, streaming du texte et des outils, arrêt propre de l'arbre de processus. Chaque thread garde son agent, son modèle et sa session. Yume choisit le protocole le plus riche de chaque CLI : **ACP** pour Gemini CLI, Cursor et Antigravity, **app-server** pour Codex, stream-json pour Claude Code (repli automatique sur le mode headless si besoin).
- **Modes d'exécution.** « Approbation » (l'agent demande avant d'éditer ou de lancer une commande, carte Autoriser/Refuser dans le fil, pour les cinq agents), « Éditions » (éditions acceptées, le reste encadré) et « Accès complet ».
- **File d'attente et redirection.** On peut écrire pendant qu'un tour tourne : Entrée met le message en file (il partira à la fin du tour), `Ctrl Entrée` ou « Rediriger » arrête le tour et repart avec ce message. La file s'affiche au-dessus du composeur.
- **Worktrees git par thread.** À la création, tu choisis entre la racine du projet et un worktree isolé sur sa propre branche (`yume/<titre>-<id>`). Le panneau Git montre la branche, les fichiers ajoutés/modifiés/supprimés et un diff lisible, rafraîchi en direct après chaque édition de l'agent.
- **Terminal intégré.** Un shell par thread côté daemon (node-pty, repli sur des pipes), affiché avec xterm.js. Il survit à la fermeture du panneau et reprend son historique.
- **MCP natif.**
  - *Client* : ajoute, active, teste des serveurs stdio ou HTTP et consulte leurs outils. Les serveurs actifs sont injectés à chaque tour dans les cinq agents, sans toucher leur configuration globale.
  - *Serveur* : le daemon expose lui-même un serveur MCP (`/mcp`) complet pour qu'un assistant distant pilote Yume : projets, agents, threads (modèle, mode, worktree, pièces jointes), messages en file ou en redirection, attente d'un tour, lecture paginée des messages et de l'activité, approbations, clôture.
- **Pièces jointes.** Images et fichiers glissés dans le composeur, transmis à l'agent (images natives pour Claude Code, Codex et les agents ACP qui les acceptent, chemins listés dans le prompt sinon).
- **Gestion des threads.** Recherche (`Ctrl K`), renommage, clôture et réouverture, sous-threads créés par un agent via MCP.
- **Cinq ciels.** Ciel bleu (jour), Lever du soleil, Coucher de soleil, Crépuscule et Brume, au choix dans la barre latérale. Toujours de la gouache mate, jamais de néon, et le logo garde son bleu d'origine quel que soit le ciel.

| | |
| --- | --- |
| ![Accueil](docs/screenshots/01-accueil.png) | ![Terminal intégré](docs/screenshots/03-terminal.png) |
| ![Serveurs MCP](docs/screenshots/04-mcp.png) | ![Sélecteur d'agents](docs/screenshots/05-selecteur-agents.png) |
| ![Carte d'approbation](docs/screenshots/06-approbation.png) | ![Thème Crépuscule](docs/screenshots/08-crepuscule.png) |
| ![Streaming en direct](docs/screenshots/07-streaming.png) | ![App Tauri native](docs/screenshots/10-app-tauri-native.png) |
| ![Ciel Lever du soleil, logo bleu intact](docs/screenshots/11-lever-du-soleil.png) | ![Sélecteur de ciel](docs/screenshots/12-selecteur-ciel.png) |
| ![Ciel Coucher de soleil](docs/screenshots/13-coucher-de-soleil.png) | ![Ciel Brume](docs/screenshots/14-brume.png) |
| ![File d'attente pendant un tour](docs/screenshots/15-file-attente.png) | ![Connexion MCP à distance](docs/screenshots/16-mcp-distance.png) |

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

L'écran « Serveurs MCP » affiche l'adresse, le jeton, la configuration à copier et des recettes de connexion à distance :

```json
{ "mcpServers": { "yume": { "type": "http", "url": "http://127.0.0.1:7420/mcp", "headers": { "Authorization": "Bearer <jeton>" } } } }
```

| Famille | Outils |
| --- | --- |
| Découvrir | `list_projects`, `add_project`, `list_providers` (modèles, modes, capacités), `list_threads` (filtre, recherche, pagination), `get_thread` |
| Lancer et écrire | `create_thread` (agent, modèle, mode, worktree, sous-thread, premier message, pièces jointes), `send_message` (`delivery` : `auto`, `now`, `queue`, `steer`), `send_queued_now`, `remove_queued_message`, `update_thread`, `interrupt_thread` |
| Suivre | `wait_for_thread` (s'arrête aussi sur une demande d'accord), `read_thread` (curseurs `before`/`after`, détail `text` ou `full`), `get_thread_activity` (outils et approbations, paginés), `get_thread_changes` (statut et diff git) |
| Approuver et clore | `list_approvals`, `respond_approval`, `settle_thread` (archive, retire le worktree si demandé), `reopen_thread` |

Les attentes durent 90 s au plus par défaut, pour passer les proxys : l'assistant rappelle `wait_for_thread` tant que le tour continue. Les pièces jointes passent en base64 ou par chemin absolu sur la machine du daemon (10 Mo max).

### Depuis une autre machine

Le daemon écoute sur `127.0.0.1`. Au choix :

```bash
# Tunnel SSH (rien d'exposé), sur la machine de l'assistant :
ssh -N -L 7420:127.0.0.1:7420 moi@ma-machine          # puis http://127.0.0.1:7420/mcp
# Tailscale (HTTPS dans le tailnet) :
tailscale serve --bg 7420                               # puis https://ma-machine.<tailnet>.ts.net/mcp
# Cloudflare (tunnel éphémère public, le jeton est la seule protection) :
cloudflared tunnel --url http://127.0.0.1:7420          # puis https://<nom>.trycloudflare.com/mcp
```

Derrière un reverse proxy (Caddy : `yume.exemple.fr { reverse_proxy 127.0.0.1:7420 }`), déclare l'adresse publique pour qu'elle s'affiche dans l'UI : `YUME_PUBLIC_URL=https://yume.exemple.fr` ou `--public-url`.

## Variables d'environnement

| Variable | Rôle |
| --- | --- |
| `YUME_DATA_DIR` | Dossier des données (défaut `~/.yume`) : base SQLite, jeton, worktrees, pièces jointes |
| `YUME_PORT`, `YUME_HOST`, `YUME_MODE` | Écoute du daemon (défaut `127.0.0.1:7420`, `local`) |
| `YUME_HOSTNAME` | Nom de machine affiché dans l'UI |
| `YUME_SHELL` | Shell du terminal intégré (défaut `$SHELL`, `pwsh`/`powershell.exe` sous Windows) |
| `YUME_PUBLIC_URL` (ou `--public-url`) | Adresse publique du daemon derrière un tunnel ou un reverse proxy, affichée dans l'écran MCP |
| `YUME_NO_AGENT_MCP=1` | Ne pas donner le serveur MCP de Yume aux agents (plus d'approbation interactive pour Claude Code) |
| `YUME_NO_ACP` | `1` : mode headless pour tous les agents ; ou liste (`cursor,gemini,codex`) : seulement pour ceux-là (pour Codex, désactive l'app-server) |
| `YUME_CLAUDE_BIN`, `YUME_CODEX_BIN`, `YUME_GEMINI_BIN`, `YUME_CURSOR_BIN`, `YUME_AGY_BIN` | Chemin d'un CLI d'agent |
| `YUME_CODEX_SANDBOX` | Force la sandbox Codex (`read-only`, `workspace-write`, `danger-full-access`), quel que soit le mode |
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
