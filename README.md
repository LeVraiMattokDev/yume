# Yume

<img src="assets/brand/yume-logo-painted-moon.png" width="96" alt="Yume logo: a painted white moon on a cobalt sky" />

Yume (夢, "dream") drives coding agents from one interface, locally (Windows, Linux, macOS) or on a remote VPS. It supports six agents: **Claude Code**, **Codex**, **Gemini CLI**, **Cursor Agent**, **Antigravity** and **Mistral Vibe CLI**.

The desktop app is built with Tauri v2. It talks to a Node daemon that runs the agents, stores everything in SQLite and can also be driven by another assistant over MCP.

![A thread in its own worktree, with the Git changes](docs/screenshots/02-thread-git.png)

## Features

- **Six agents, one thread list.** Installed CLIs are detected (on Windows too: native installers, npm, pnpm, Scoop, Volta and the full user PATH), models are listed, text and tool calls stream live, and the whole process tree stops cleanly. Each thread keeps its agent, model and session.
- **Context follows the thread.** Switch from Claude Code to Codex mid thread and Codex gets the conversation so far (budgeted, the full transcript in a file). Switch back and Claude Code resumes its own session with only what it missed. A thin divider says what was shared; it can be turned off in Settings.
- **Context at a glance.** A ring in the composer shows how full the agent's context is; click it for what fills it (conversation, tools, memory, skills). When it passes 80%, Claude Code and Codex compact it **in the background**, between two replies: keep typing, your message goes right after. **Compact now**, `/compact` and the command palette do it on demand. Gemini CLI, Cursor Agent, Antigravity and Mistral Vibe show their context when they report it, and compact on their own.
- **Rewind.** **Edit** on any of your messages takes the thread back to it: that message returns to the composer and what followed leaves the thread. In a worktree thread, **Restore files** also puts the files back as they were before that turn (Yume saves them before every turn, without touching the branch). The agent starts a fresh session with the conversation that remains.
- **AppShot.** Press **Left Shift + Right Shift** together from any app: Yume takes the whole screen, comes forward and drops the picture into the composer with a short flash. The chord can be changed in Settings > Shortcuts, or turned off; the command palette takes one too. On Linux the picture comes from the desktop's screenshot portal; global keys need an X11 session (Wayland apps cannot read the keyboard).
- **Dictation.** The microphone button in the composer turns speech into text with Whisper (whisper.cpp), on your computer: nothing is sent anywhere. The model (57 MB fast, or 181 MB accurate) is downloaded once on first use and checked against its published SHA-256. Talk, click again, and the text lands at the caret; Escape drops it.
- **Native protocols.** ACP for Gemini CLI, Cursor Agent, Antigravity and Mistral Vibe CLI, app-server for Codex, stream-json for Claude Code. Gemini CLI, Cursor Agent and Antigravity can fall back to headless JSON.
- **Execution modes.** **Ask** (approval requests appear as Allow/Deny cards in the thread, or in the corner of the window for other threads), **Auto-edit** (edits accepted, the rest gated) and **Full access**. "Allow for this thread" stops asking for one tool, until you take it back in the permissions menu.
- **Steer and queue.** While a turn runs, Enter **steers**: the turn stops and restarts with that message. `Ctrl+Enter` or **Queue** keeps it for the end of the turn. Queued items have **Send now**, and **Edit** to take them back to the composer.
- **Git worktree per thread.** Start in the project root or in an isolated worktree on its own branch (`yume/<title>-<id>`). The Changes tool shows the branch, the changed files, those already committed but not merged, and a readable diff, refreshed after each agent edit. When a merge stops on a conflict, one click asks the agent to solve it. Archiving a thread keeps its branch; deleting it takes the worktree, the branch and the attachments off the disk.
- **Compare.** Give the same task to two, three or four agents (or to one agent with different models or efforts), each in its own worktree. They work side by side: answer, stop or follow up with one of them or with all, then read what each did to a file, next to each other. **Keep this one** merges the winner into your branch. Archive the others when you like: their branches stay.
- **Interfaces in the chat.** When a slider, a table to sort or a chart says it better than text, the agent draws a small interface right in its reply, in the colors of Yume. What you choose there can go back to it as your next message.
- **Artifacts.** Ask for a page, a drawing, a document or a script: the agent makes it beside the conversation, with a live preview, its code and every version. You can go back to an older version, and an error in the page is one click away from being fixed. Artifacts run in a sandbox, away from your files and the web: they only load fonts from Google Fonts and libraries from cdnjs.
- **Designs.** The **Design** button (or `/design`) asks for a web page, an app screen, a dashboard or a poster. The agent first reads a design guide and studies finished examples, then looks at its own work on a desktop and a phone screen and corrects it. The looking needs Chrome, Edge or Chromium on the daemon's machine.
- **Tools panel.** A resizable column next to the thread: **Files** (the project tree with its changes marked, and a colored preview of code, text and images, confined to the project folder by the daemon; the files a reply links to open there, and its images show in the reply; the folder opens in your file manager or your editor), **Browser** (your dev server or any web page, with back, forward, reload and "Open in browser"; sites that refuse to be framed get a clear message instead of a blank page), **Changes** and **Artifacts**, with the terminal one click away.
- **Built-in terminal.** One shell per thread on the daemon side (node-pty, with a pipe fallback), rendered with xterm.js. It survives closing the panel and keeps its scrollback. Click an address it prints: your dev server opens in **Browser**, next to the thread.
- **MCP client.** Add, enable and test stdio or HTTP servers and browse their tools. Enabled servers are passed to agents on each turn, without touching their global config.
- **MCP server.** The daemon exposes `/mcp` so a remote assistant can drive Yume: projects, agents, threads, queued or steered messages, waiting on a turn, paged reads, approvals and closing threads. A Grok Bot and OpenBot section gives the URL, the header and a config to copy, with short Tailscale, Cloudflare and VPS guides.
- **On your phone.** A native app for Android and iPhone, paired with a QR code: follow your threads, write to the agents, answer their requests, commit, use the terminal, from your tailnet or through a tunnel, with notifications. Or the browser of the phone, over your tailnet. See [below](#on-your-phone).
- **Bakus (beta).** Small bots with a web browser of their own, which you name, dress and give a job. See [below](#bakus-beta).
- **Saved prompts.** Keep the prompts you write often in Settings, with a name. Type `/` in the composer to find one next to the commands: its text lands in your message, nothing is sent.
- **Replies first.** Text, code and tables read like a page. What the agent did between them is one quiet line ("Read 2 files, ran 1 command"): click it for each step, with its output or its diff.
- **Attachments.** Drop images and files on the conversation, or paste them. A text too long for a message goes along as a file when you paste it. A click shows an image in full. Images are sent natively where the agent supports it, otherwise paths are listed in the prompt.
- **One list of threads.** The sidebar shows your threads, the latest first, whatever their project. A thread that finished while you were elsewhere keeps a dot and a bold title until you open it. One click archives a thread (`Ctrl+Shift+A`), with an Undo; the archive sits at the bottom and slides up when you open it. Search titles and messages of every thread (`Ctrl+K`), rename, pin and reopen. Right click (or the discreet "more" button) on a thread opens Yume's own menu; fields and selected text get Copy, Cut, Paste and Select all, and words of a conversation Quote.
- **Sub-agents.** Threads an agent starts over MCP sit under their parent in the sidebar with a live dot (working, done, failed), and the parent thread lists them in a strip: one click opens one.
- **Projects.** Picked above the composer when you start a thread. Add one by typing its path or with the system folder picker (desktop app, local daemon). Rename it, or remove it from Yume: that only forgets it in Yume's database, no file or folder on disk is touched.
- **No project needed.** Start a thread right away, like in a terminal: it runs in your home folder (or the folder set in Settings). Projects stay one click away.
- **Exact model names.** `Claude Opus 5.5`, `Claude Sonnet 5.5`, `Gemini 4 Neon`: versions come from the CLIs themselves (session init, ACP model lists), so a new release shows up with its real name.
- **Favorite models.** The star next to a model (or `F` from the keyboard) pins it under **Favorites**, at the top of the picker, whatever its agent. The picker opens there when the current model is one of them.
- **Reasoning effort.** Pick how hard the agent thinks, per thread, right next to the model: Claude Code `--effort` (Low to Max), Codex reasoning effort and the Antigravity thinking level. Only the levels the model really accepts are offered, and the picker hides when there are none (Gemini CLI, for one). A default effort lives in Settings.
- **Usage.** The gauge at the bottom of the sidebar opens a full screen: what you spent per day and per agent, in cost or tokens, over a day, a week, a month, three months or all time, then the detail per model and per day. The cost is what the agent reports, or an estimate at the public API prices (Claude, OpenAI, Gemini, dated); models without a known price say so instead of guessing.
- **Limits.** What each agent really reports: Codex and Antigravity 5 hour and weekly limits (free reads), Claude Code limits seen during turns or on demand, Mistral Vibe weekly and monthly limits after each reply or on demand, and whether you are ahead of them. Gemini CLI and Cursor Agent expose no quota, so Yume shows **Unavailable** and the tokens it counted itself.
- **Coming from T3 Code.** **Import**, in Settings, brings your threads in, with their projects, commands, edits and attachments. Claude Code and Codex threads resume their own session; the others are given the conversation. T3 Code's files are only read, and importing again only adds what is new.
- **Settings.** One pane per subject: language, sky and chats folder; the agents you use and what a new thread starts with; saved prompts; shortcuts; connection, MCP servers and phone; updates.
- **Four languages.** English (default), French, German and Spanish. One typed file per language; a missing key fails the build.
- **What's new.** After every update (installer or in-app updater), a small popup lists what changed, even before the daemon answers. It counts as seen once dismissed. It can be reopened from Settings.
- **Five themes.** **Blue Sky** (default), **Sunrise**, **Sunset**, **Dusk** and **Mist**, picked under Theme in Settings. Matte gouache, no neon. The logo always keeps its original blue.
- **Made for Yume.** Its own icon set, short animations that follow the trigger (and stop with reduced motion), and confirmations shown in place, never in a browser dialog.

| | |
| --- | --- |
| ![New thread: pick a project and a worktree](docs/screenshots/01-home.png) | ![Built-in terminal](docs/screenshots/03-terminal.png) |
| ![MCP servers](docs/screenshots/04-mcp.png) | ![Agent picker with five agents](docs/screenshots/05-agent-picker.png) |
| ![Approval card](docs/screenshots/06-approval.png) | ![Live streaming](docs/screenshots/07-streaming.png) |
| ![Dusk sky](docs/screenshots/08-dusk.png) | ![Daemon unreachable screen](docs/screenshots/09-connect.png) |
| ![Sunrise sky, the logo stays blue](docs/screenshots/11-sunrise.png) | ![Settings](docs/screenshots/17-settings.png) |
| ![Sunset sky](docs/screenshots/13-sunset.png) | ![Mist sky](docs/screenshots/14-mist.png) |
| ![Queued messages during a turn](docs/screenshots/15-queue.png) | ![Remote MCP connection recipes](docs/screenshots/16-mcp-remote.png) |
| ![Settings in French](docs/screenshots/18-language.png) | ![New thread without a project](docs/screenshots/19-no-project.png) |
| ![Exact model names with versions](docs/screenshots/20-models.png) | ![Subscription limits](docs/screenshots/21-usage.png) |
| ![What's new after an update](docs/screenshots/22-whats-new.png) | ![Daemon status, shown in place](docs/screenshots/23-daemon-status.png) |
| ![Manage agents opens Settings on Agents](docs/screenshots/24-manage-agents.png) | ![Delete asks in place](docs/screenshots/25-confirm-in-place.png) |
| ![Reasoning effort, only the levels the model accepts](docs/screenshots/26-effort.png) | ![Usage: the cost per day and per agent](docs/screenshots/27-usage-models.png) |
| ![Tools panel: project files and a colored preview](docs/screenshots/28-files.png) | ![Tools panel: built-in browser on a local dev server](docs/screenshots/29-browser.png) |
| ![A site that refuses frames, said plainly](docs/screenshots/30-browser-blocked.png) | ![A conversation in the new type](docs/screenshots/31-typography.png) |
| ![Compare: the same task for three agents](docs/screenshots/35-compare-setup.png) | ![Their answers side by side, with time, tokens and cost](docs/screenshots/36-compare.png) |
| ![What each of them did to the same file](docs/screenshots/37-compare-files.png) | ![An interface drawn by the agent in its reply](docs/screenshots/38-chat-ui.png) |
| ![Asking for a design](docs/screenshots/39-design.png) | ![The design in the panel, as an artifact](docs/screenshots/40-artifact.png) |
| ![The archive open in the sidebar, and a message for a Baku](docs/screenshots/41-archive.png) | |

## Bakus (beta)

In Japanese tales, the baku eats bad dreams. In Yume, a Baku takes the dull hours of the web: comparing prices, reading the news, filling in forms, clicking through a site to find what is broken. Turn them on under **Beta features** in Settings: their faces line up at the top of the sidebar, and show who is at work and who needs you.

![The Bakus, each with its last screen and what it said](docs/screenshots/32-bakus.png)

- **As many as you like.** Each one has a name, a coat, a job, an agent (any of yours that takes MCP servers), a memory, a folder and one ongoing conversation.
- **Ask from anywhere.** They wait on the composer of a new thread: pick one, or start any message with `@Momo`. The answer comes back where you asked.
- **Its own browser.** A Baku runs Chrome, Edge, Chromium or Brave with a profile that only it uses: it never sees your tabs, your accounts or another Baku's. The sites you sign it in to stay signed in.
- **Live, and in your hands.** Watch its screen while it works. **Take control** gives you the mouse and the keyboard, on any page; it waits until you give them back. For a sign-in, a code or a payment it calls you.
- **It asks first.** A careful Baku asks before it sends, publishes, deletes, accepts or buys anything. A free one only asks before it buys. The question comes as a card, in its room or in the corner of the window. "Always here" stops asking for one kind of action on one site, until you take it back in its settings. Yume reads the page to tell what a button does, and a page can be misleading: keep the accounts that matter most out of its reach.
- **Routines.** At a set time, at an interval, once, or when a page changes (which costs no token until it does), even with the window closed, as long as Yume's service runs. Set them yourself or ask in the chat: "every morning at 8, give me the five stories that matter".

| | |
| --- | --- |
| ![A Baku at work, its browser live](docs/screenshots/33-baku-room.png) | ![A Baku asks before it sends](docs/screenshots/34-baku-asks.png) |

## Install

Windows: download `Yume_x.y.z_x64-setup.exe` from the [latest release](https://github.com/LeVraiMattokDev/yume/releases/latest) and run it. Node is bundled, nothing else to install besides your agents. The installer is not code signed yet, so SmartScreen asks for confirmation (More info, Run anyway).

Updates: Yume checks the releases at startup and every few hours. When a new version is out, an **Update** button appears at the bottom of the sidebar; it downloads, installs and restarts the app. A local daemon left running by an older version is replaced at the next start.

Other platforms: build from source (below).

## Getting started

Requirements: Node 22.12+, pnpm 10, and for the desktop app Rust plus the Tauri v2 prerequisites for your platform, and CMake (dictation builds whisper.cpp). On Linux without libclang, set `WHISPER_DONT_GENERATE_BINDINGS=1` to use the bindings shipped with whisper-rs. Install and sign in to at least one agent (`claude`, `codex`, `gemini`, `cursor-agent`, `agy` or `vibe-acp`).

```bash
pnpm install
pnpm dev:daemon        # local daemon on ws://127.0.0.1:7420/ws
pnpm dev:ui            # UI in the browser at http://localhost:1420
pnpm tauri dev         # or the Tauri desktop app
```

The daemon writes `~/.yume/daemon.json` (address and token). The Tauri app and the Vite dev server read it, so no manual setup is needed.

The Tauri app starts the local daemon itself if it does not respond. A packaged build runs the bundled daemon (`resources/daemon/yume-daemon.mjs`) with the bundled Node if present, otherwise `node` from `PATH`. In development it runs `pnpm --filter @yume/daemon start`.

### Nightly

In the Windows app, open **Settings > About > Update channel**. Stable is the default. Nightly checks for signed builds of `main` when selected, at startup and every five minutes. Click Update when you are ready to restart. Switch back to Stable to install the latest public release. Both channels share your data. Nightly may contain bugs, so back up important work before trying it.

#### Local development

Run `pnpm nightly` to follow local `main`, or `pnpm nightly my/branch` for another local branch. Add `--web` to use http://localhost:1420 without Rust. Type a branch name in the same terminal and press Enter to switch. Use Ctrl+C to stop.

The launcher checks the selected local branch every two seconds. New commits reach the development servers without a push. Pull to pick up changes from GitHub. Your working files stay in place, including uncommitted edits. Only follow branches you trust, since their code runs locally. Switching or committing can restart the daemon and interrupt active work.

For a Windows preview of another branch, select it in [Nightly runs](https://github.com/LeVraiMattokDev/yume/actions/workflows/nightly.yml) and download the artifact from a successful push. These branch previews require manual updates.

### Demo

To work on the UI without any agent quota, start the daemon with its demo agent (`--mock`, off otherwise) and seed some data:

```bash
pnpm --filter @yume/daemon start --mock
pnpm --filter @yume/daemon seed:demo
```

### Mistral Vibe CLI with a Mistral subscription

On the machine running the daemon, install Mistral Vibe 3.2.9 or newer with `uv tool install --upgrade mistral-vibe`. Run `vibe --setup` and sign into your Mistral account using the browser or device-code flow. In Yume, open **Settings > Agents** and click **Check again** if the agent is waiting for sign-in.

Yume launches `vibe-acp` and checks for the CLI's subscription login. The model picker offers the models of your Vibe with their thinking levels, and **Default model** is the one of its configuration. The first reply of a thread takes a few seconds more, the time Vibe needs to start; it then stays open for five minutes.

Vibe only follows the `AGENTS.md` of a folder it trusts: Yume asks once, unless the thread has full access. **Usage > Limits** shows what is left of your week and your month. [Mistral Vibe setup guide](https://docs.mistral.ai/vibe/code/cli)

## Remote daemon (VPS)

```bash
YUME_DATA_DIR=/srv/yume pnpm --filter @yume/daemon start --remote --allow-origin https://your-domain
```

In remote mode the daemon listens on `0.0.0.0`. Put it behind TLS (Caddy, Tailscale, ...). Then, in the app's connect screen, enter `wss://.../ws` and the token from `/srv/yume/token`.

## On your phone

Two ways in: the mobile app, or the browser of the phone over Tailscale. Both open with a code from **Settings**, then **Pair a phone**, on the computer. A code works once, for 10 minutes, and is never sent as part of an address.

### The mobile app

A native app for Android and iPhone (`apps/mobile`): threads, search in titles and messages, new threads with the agent, the mode and an isolated branch, live replies, queued messages, photos, permission requests, changes with commit, merge and pull request, files and the terminal. It can hold several computers and follows the five skies and the four languages. When Bakus are enabled, you can search their conversations, send messages and answer requests from your phone. Managing Bakus and controlling their browser still require the computer, as do artifacts, comparisons, usage and MCP. On compatible iPhones, controls use Liquid Glass unless Reduce Transparency is enabled.

The phone reaches the computer in one of these ways, and moves between those it knows by itself:

- **Tailscale**: private, with an address that never changes. `tailscale serve --bg 7420` on the computer, once.
- **Public tunnel**: from anywhere, without an account or anything to install on the phone. It needs [cloudflared](https://github.com/cloudflare/cloudflared/releases) on the computer, and is closed until you press **Open the tunnel**. Its address is new each time and can take a few minutes to exist, so a phone that only knows the tunnel pairs again after it was closed. Only the pairing and the connection of the app go through it, not `/mcp` nor the web app. The traffic is encrypted up to Cloudflare, which could read it.
- **Your own address**, given to the daemon with `YUME_PUBLIC_URL`: type it in the app with the code.

Each phone gets a key of its own, listed under **Paired phones**: remove it there and that phone is out at once. While it is paired, it can do what you can do in the app, terminal included.

**Notifications** tell you when an agent needs permission or finishes a task. On iOS without push credentials, Yume can show local alerts while the app is open and connected. Alerts when the app is closed require a build with an Expo project and push credentials for Apple or Google. Push notifications include the thread title but no message content.

| | | | |
| --- | --- | --- | --- |
| ![The threads in the mobile app, one waits for an answer](docs/screenshots/46-app-threads.png) | ![A permission request in the mobile app](docs/screenshots/47-app-approval.png) | ![The changes of a thread in the mobile app](docs/screenshots/48-app-changes.png) | ![The terminal in the mobile app](docs/screenshots/49-app-terminal.png) |

The app is not in the stores: build it from the source. Android needs JDK 17 or 21 and the Android SDK, iOS needs a Mac with Xcode.

A personal iPhone build can also come from the **iPhone IPA** workflow: it produces an unsigned `Yume.ipa` for a physical device. Sign it with your Apple ID (Sideloadly, AltStore, or Xcode) before installing it. The app icon is the full-bleed moon on cobalt, so iOS can mask it.

```bash
pnpm install
pnpm --filter @yume/mobile android     # builds, installs and starts it on a phone or an emulator
pnpm --filter @yume/mobile ios
```

Or in the cloud with [EAS](https://docs.expo.dev/build/introduction/), from `apps/mobile`: `npx eas-cli build --profile preview --platform android` gives an APK. For notifications, set `EAS_PROJECT_ID` to your Expo project and, on Android, `GOOGLE_SERVICES_JSON` to the path of your Firebase file, both when the app is built.

On Windows, the native build fails past 260 characters in a path: keep the repository in a short folder (`C:\y`), with `node-linker=hoisted` in `.npmrc`.

### In the browser

The daemon also serves the desktop app, so a phone on your tailnet can follow your threads, write to the agents and answer permission requests without installing Yume. Install [Tailscale](https://tailscale.com) on the computer and on the phone, then:

1. On the computer, once: `tailscale serve --bg 7420`. It gives the daemon an HTTPS address that only your tailnet reaches. If `tailscale serve status` already shows `http://127.0.0.1:7420`, there is nothing to do.
2. In Yume, open **Settings > Connection**, then **Pair a phone**, and scan the QR code with the phone's camera.
3. On an iPhone, tap **Share**, then **Add to Home Screen**, open Yume from the home screen and type the code shown on the computer: an app on the home screen does not share Safari's storage. Other phones pair as soon as the link opens.

The token is never in the QR code nor in an address. Use `serve`, not `funnel`: the daemon refuses to serve the app or to pair over Funnel. Running from the source, `pnpm -r build` builds the app the daemon serves.

The browser has the threads, their conversations and artifacts, new threads and permission requests. The terminal, files, browser and changes stay on the computer, and there are no push notifications: a request waits until you open it. A phone paired this way holds the daemon's token. **Unpair** in its Settings makes it forget it; to shut a lost phone out, delete `~/.yume/token` and restart the daemon.

| | | | |
| --- | --- | --- | --- |
| ![The threads on a phone](docs/screenshots/43-phone-threads.png) | ![A thread on a phone](docs/screenshots/44-phone-thread.png) | ![A permission request on a phone](docs/screenshots/45-phone-approval.png) | ![Pairing a phone from the computer](docs/screenshots/42-pair-phone.png) |

## Connect an assistant over MCP

The **MCP servers** screen shows the address, the token, a config to copy and remote connection recipes.

```json
{
  "mcpServers": {
    "yume": {
      "type": "http",
      "url": "http://127.0.0.1:7420/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

| Group | Tools |
| --- | --- |
| Discover | `list_projects`, `add_project`, `list_providers` (models, modes, capabilities), `list_threads` (filter, search, paging), `get_thread` |
| Start and write | `create_thread` (agent, model, mode, worktree, sub-thread, first message, attachments), `send_message` (`delivery`: `auto`, `now`, `queue`, `steer`), `send_queued_now`, `remove_queued_message`, `update_thread`, `interrupt_thread` |
| Follow | `wait_for_thread` (also returns on an approval request), `read_thread` (`before`/`after` cursors, `text` or `full` detail), `get_thread_activity` (tools and approvals, paged), `get_thread_changes` (git status and diff) |
| Approve and close | `list_approvals`, `respond_approval`, `settle_thread` (archives, optionally removes the worktree), `reopen_thread` |

Waits last at most 90 s by default so they pass through proxies. The assistant calls `wait_for_thread` again while the turn is still running. Attachments are sent as base64 or as an absolute path on the daemon machine (10 MB max).

### From another machine

The daemon listens on `127.0.0.1`. Pick one:

```bash
# SSH tunnel (nothing exposed), on the assistant's machine:
ssh -N -L 7420:127.0.0.1:7420 you@yume-local      # then http://127.0.0.1:7420/mcp
# Tailscale (HTTPS inside your tailnet; `funnel` instead of `serve` for a bot hosted on the internet):
tailscale serve --bg 7420                          # then https://yume-local.<tailnet>.ts.net/mcp
# Cloudflare quick tunnel (public, the token is the only protection):
cloudflared tunnel --url http://127.0.0.1:7420     # then https://<name>.trycloudflare.com/mcp
```

Behind a reverse proxy, for example Caddy:

```
yume.example.com {
  reverse_proxy 127.0.0.1:7420
}
```

Declare the public address so the UI shows it: `YUME_PUBLIC_URL=https://yume.example.com` or `--public-url https://yume.example.com`.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `YUME_DATA_DIR` | Data directory (default `~/.yume`): SQLite database, token, worktrees, attachments |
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
| `YUME_CODEX_SANDBOX` | Force the Codex sandbox (`read-only`, `workspace-write`, `danger-full-access`) whatever the mode |
| `YUME_DAEMON_COMMAND` | (Tauri app) command used to start the local daemon |

## Useful commands

| Command | Purpose |
| --- | --- |
| `pnpm -r test` | Daemon tests (agent protocols, full WebSocket turn, approvals, worktrees, terminal, MCP server, project removal that leaves the disk alone and refuses work started meanwhile) and desktop tests (What's new, versions in sync, notes in every language, right-click menu keys and cut, bot URL and token mask, folder picker) |
| `pnpm -r typecheck` | TypeScript check for all packages |
| `pnpm -r build` | UI build and daemon bundle (`packages/daemon/dist/`) |
| `pnpm screenshots` | UI screenshots into `docs/screenshots/` (demo daemon and Vite running) |
| `pnpm check:ui` | Browser checks in four languages: the composer stays on one line, pickers work from the keyboard, the Usage screen and the sidebar hold in the smallest window (demo daemon and Vite running) |
| `pnpm --filter @yume/mobile android` (or `ios`) | Build the mobile app and start it on a phone or an emulator |
| `pnpm tauri build` | Desktop package with the bundled daemon (NSIS/MSI on Windows, deb/AppImage on Linux) |

Shortcuts: `Ctrl+N` new thread, `Ctrl+K` search, `Ctrl+F` find in the thread, ``Ctrl+` `` terminal, `Ctrl+Shift+E` files, `Ctrl+Shift+B` browser, `Ctrl+Shift+G` Git changes, `F7` and `Shift+F7` next and previous change, `Ctrl+Shift+P` artifacts, `Ctrl+Shift+A` archive the thread, `Ctrl+Shift+D` the Bakus, `Ctrl+,` settings, `Esc` closes the open panel.

Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Releases: [docs/RELEASING.md](docs/RELEASING.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
