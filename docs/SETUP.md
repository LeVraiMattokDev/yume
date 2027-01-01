# Setup

## Build from source

Requirements: Node 24+, pnpm 10+, and for the desktop app Rust plus the Tauri v2 prerequisites for your platform, and CMake (dictation builds whisper.cpp). On Linux without libclang, set `WHISPER_DONT_GENERATE_BINDINGS=1` to use the bindings shipped with whisper-rs. Install and sign in to at least one agent (`claude`, `codex`, `gemini`, `cursor-agent`, `agy` or `vibe-acp`).

```bash
pnpm install
pnpm dev:daemon        # local daemon on ws://127.0.0.1:7420/ws
pnpm dev:ui            # UI in the browser at http://localhost:1420
pnpm tauri dev         # or the Tauri desktop app
```

The daemon writes `~/.yume/daemon.json` (address and token). The Tauri app and the Vite dev server read it, so no manual setup is needed.

The Tauri app starts the local daemon itself if it does not respond. A packaged build runs the bundled daemon (`resources/daemon/yume-daemon.mjs`) with the bundled Node if present, otherwise `node` from `PATH`. In development it runs `pnpm --filter @yume/daemon start`.

## Updates and Nightly

Yume checks the releases at startup and every few hours. When a new version is out, an **Update** button appears at the bottom of the sidebar; it downloads, installs and restarts the app. A local daemon left running by an older version is replaced at the next start.

In the Windows app, open **Settings > About > Update channel**. Stable is the default. Nightly checks for signed builds of `main` when selected, at startup and every five minutes. Click Update when you are ready to restart. Switch back to Stable to install the latest public release. Both channels share your data. Nightly may contain bugs, so back up important work before trying it.

## Follow a local branch

Run `pnpm nightly` to follow local `main`, or `pnpm nightly my/branch` for another local branch. Add `--web` to use http://localhost:1420 without Rust. Type a branch name in the same terminal and press Enter to switch. Use Ctrl+C to stop.

The launcher checks the selected local branch every two seconds. New commits reach the development servers without a push. Pull to pick up changes from GitHub. Your working files stay in place, including uncommitted edits. Only follow branches you trust, since their code runs locally. Switching or committing can restart the daemon and interrupt active work.

For a Windows preview of another branch, select it in [Nightly runs](https://github.com/LeVraiMattokDev/yume/actions/workflows/nightly.yml) with **Run workflow** and download the artifact of that run. These branch previews require manual updates.

## Mistral Vibe CLI with a Mistral subscription

On the machine running the daemon, install Mistral Vibe 3.2.9 or newer with `uv tool install --upgrade mistral-vibe`. Run `vibe --setup` and sign into your Mistral account using the browser or device-code flow. In Yume, open **Settings > Agents** and click **Check again** if the agent is waiting for sign-in.

Yume launches `vibe-acp` and checks for the CLI's subscription login. The model picker offers the models of your Vibe with their thinking levels, and **Default model** is the one of its configuration. The first reply of a thread takes a few seconds more, the time Vibe needs to start; it then stays open for five minutes.

Vibe only follows the `AGENTS.md` of a folder it trusts: Yume asks once, unless the thread has full access. **Usage > Limits** shows what is left of your week and your month. [Mistral Vibe setup guide](https://docs.mistral.ai/vibe/code/cli)

## Remote daemon (VPS)

```bash
YUME_DATA_DIR=/srv/yume pnpm --filter @yume/daemon start --remote --allow-origin https://your-domain
```

In remote mode the daemon listens on `0.0.0.0`. Put it behind TLS (Caddy, Tailscale, ...). Then, in the app's connect screen, enter `wss://.../ws` and the token from `/srv/yume/token`.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `YUME_TOKEN` | Token that apps and assistants connect with, 32 characters at least (default: one is generated and kept in the `token` file of the data directory). Set it when a server gets its secrets from the environment. Anyone who has it controls Yume and its terminal, so keep it secret |
| `YUME_ALLOWED_ORIGINS` | Web addresses allowed to connect to the daemon from a browser, separated by commas: `https://yume.example.com,https://other.example.com`. The desktop app and `http://localhost:1420` always are. Same as `--allow-origin`, which can be repeated |
| `YUME_DATA_DIR` | Data directory (default `~/.yume` on Windows and Linux): SQLite database, token, worktrees, attachments. The Linux vault uses `$XDG_DATA_HOME/yume-vault` instead |
| `YUME_PORT`, `YUME_HOST`, `YUME_MODE` | Daemon listen address and mode (default `127.0.0.1:7420`, `local`) |
| `YUME_HOSTNAME` | Machine name shown in the UI |
| `YUME_SHELL` | Shell for the built-in terminal (default `$SHELL`, `pwsh`/`powershell.exe` on Windows) |
| `YUME_PUBLIC_URL` (or `--public-url`) | Public daemon address behind a tunnel or reverse proxy, shown in the MCP screen |
| `YUME_NO_PRICE_FEED=1` | Do not fetch the prices of new models from models.dev (once a day) |
| `YUME_NO_AGENT_MCP=1` | Do not give Yume's MCP server to agents (disables interactive approvals for Claude Code) |
| `YUME_NO_ACP` | `1`: disable ACP and Codex app-server. Or a list (`cursor,gemini,codex`): disable it for those agents. Mistral Vibe requires ACP. |
| `YUME_CLAUDE_BIN`, `YUME_CODEX_BIN`, `YUME_GEMINI_BIN`, `YUME_CURSOR_BIN`, `YUME_AGY_BIN` | Path to an agent CLI |
| `YUME_VIBE_ACP_BIN` | Path to the Mistral Vibe ACP executable (`vibe-acp`) |
| `YUME_BROWSER_BIN` | Browser for the Bakus and for looking at designs (default: the first of Chrome, Edge, Chromium and Brave found on the machine) |
| `YUME_PROCESS_MODE` | `pty` runs the agents in a pseudo terminal, for a CLI that refuses to work without one. The default, `pipe`, is the reliable choice. Same as `--pty` |
| `YUME_CODEX_SANDBOX` | Force the Codex sandbox (`read-only`, `workspace-write`, `danger-full-access`) whatever the mode |
| `YUME_ENABLE_MOCK=1` | Add the demo agent, to work on Yume without using any quota. Same as `--mock` |
| `YUME_DAEMON_COMMAND` | (Tauri app) command used to start the local daemon |

## Useful commands

| Command | Purpose |
| --- | --- |
| `pnpm -r test` | Daemon tests (agent protocols, full WebSocket turn, approvals, worktrees, terminal, MCP server, project removal that leaves the disk alone and refuses work started meanwhile) and desktop tests (What's new, versions in sync, notes in every language, right-click menu keys and cut, bot URL and token mask, folder picker) |
| `pnpm -r typecheck` | TypeScript check for all packages |
| `pnpm -r build` | UI build and daemon bundle (`packages/daemon/dist/`) |
| `pnpm screenshots` | UI screenshots into `docs/screenshots/` of a demo it starts itself |
| `pnpm check:ui` | Browser checks in four languages: the composer stays on one line, pickers work from the keyboard, the Usage screen and the sidebar hold in the smallest window. Starts its own demo |
| `pnpm --filter @yume/mobile android` (or `ios`) | Build the mobile app and start it on a phone or an emulator |
| `pnpm tauri build` | Desktop package with the bundled daemon (NSIS/MSI on Windows, deb/AppImage on Linux) |

For the demo agent and seeded data, see [CONTRIBUTING.md](../CONTRIBUTING.md#local-development).
