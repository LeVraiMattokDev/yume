# Yume architecture

```
apps/desktop        Tauri v2 (minimal Rust) + React 19 / Vite / Tailwind v4
apps/mobile         Android and iOS app: Expo / React Native, expo-router
packages/ui         "Painted blue sky" design system: tokens, SVG clouds, primitives
packages/protocol   Types and schemas shared by the UI and the daemon (entities, events, RPC)
packages/daemon     Node engine: SQLite/Drizzle, WebSocket, agents, git, terminal, MCP client and server
```

## Principle

The UI, on the desktop or on a phone, never talks to the CLIs. It talks to the **daemon** over a single WebSocket. The daemon starts the agents, normalizes their output, persists everything in SQLite and broadcasts events. The same daemon serves the desktop app, a local browser or a remote client (VPS).

```
 UI (Tauri / browser)                 external assistant
        │  wss + token                       │  HTTP + Bearer
        ▼                                    ▼
 daemon ──────────────────────────────── /mcp (Yume's MCP server)
   ├── SQLite (projects, threads, messages, MCP servers)
   ├── providers ── claude · codex · gemini · cursor-agent · agy
   ├── git ──────── worktrees, status, diff
   ├── terminal ─── one shell per thread (node-pty or pipes)
   └── MCP client ─ stdio / HTTP servers declared by the user
```

## Protocol (`packages/protocol`)

- Frames: `challenge` (a nonce), `proof` (the daemon signs it with the token: any program can take the port of a daemon that is down), `auth` (the client signs in turn, 5 s max) then `hello`. The app never sends the token itself; older clients may, in `auth`; after that `req`/`res` (typed RPC, params validated with zod) and `evt`.
- Message events: `message.created`, `message.delta`, `message.part` (tool, approval, with category and diff), `message.completed`, `turn.started/completed/failed`, `thread.updated`.
- Thread-scoped events, sent only to subscribers (`threads.subscribe`): message stream, `terminal.data`, `terminal.exit`, `git.changed`.
- RPCs added in phase 2: `threads.settle`, `approvals.respond`, `approvals.list`, `git.status`, `git.diff`, `terminal.open/write/resize/close`, `mcp.update`, `threads.queue`, `threads.dequeue`, `threads.promote`.
- `threads.send` accepts `delivery` (`now`, `auto`, `queue`, `steer`) and returns `{ status: "started", turnId }` or `{ status: "queued", queueId, position }`. The global `thread.queue` event broadcasts a thread's queue.
- `threads.search` reads the messages back, latest first and 100 at a time (`src/search.ts`), so it needs no index: SQLite takes the written text out of `parts`, then case and accents are folded in JavaScript. A common word answers in milliseconds; a word found nowhere reads everything (about 1.3 s for 550 MB), without ever holding the daemon for more than a page. A new search on the same connection ends the previous one.

## Agents (`packages/daemon/src/providers`)

`ProviderAdapter`: `detect()`, `listModels()`, `runTurn(ctx)`. The `TurnContext` carries the mode, the enabled MCP servers, attachments, access to Yume's MCP server, a temp directory and `requestApproval()`. The agent emits a small vocabulary (`text.delta`, `tool.start`, `tool.end`, `session`, `usage`, ...) that `TurnRunner` turns into messages.

Each CLI is driven through the richest protocol it offers, detected at runtime from its `--help` output. Otherwise Yume falls back to headless JSON. One process per turn; the agent session is resumed on the next turn.

| Agent | Preferred protocol | Headless fallback | Resume | MCP injection | Interactive approval | Images |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code | `claude -p` stream-json (input and output) | none | `--resume` | `--mcp-config` (file per turn) | yes, `--permission-prompt-tool mcp__yume__approval_prompt` | base64 |
| Codex | `codex app-server` (JSON-RPC) | `codex exec --json` | `thread/resume` | thread `config["mcp_servers.<name>"]` | yes: commands, file changes, MCP confirmations | `localImage` |
| Gemini CLI | ACP, `gemini --acp` | stream-json | `session/load` | `session/new { mcpServers }` | yes, `session/request_permission` | inline if the agent advertises it |
| Cursor Agent | ACP, `cursor-agent acp` | stream-json | `session/load` | `session/new { mcpServers }` | yes | inline if advertised |
| Antigravity | ACP, `agy acp` | stream-json | `session/resume` | `session/new { mcpServers }` (stdio and HTTP) | yes | inline |
| Mistral Vibe CLI | ACP, `vibe-acp` | none | `session/resume` | `session/new { mcpServers }` (stdio and HTTP) | yes | inline |

Mode mapping:

| Yume mode | Claude Code | Codex (approval / sandbox) | ACP agents (`session/set_mode`) |
| --- | --- | --- | --- |
| Ask | `default` + approval tool | `untrusted` / `workspace-write`, so that an allowed command can write | `default`, `ask` or `normal`; each request becomes a card |
| Auto-edit | `acceptEdits` + approval tool | `untrusted` / `workspace-write`; Yume accepts edits inside the thread's folder on its own | `accept-edits`, `acceptEdits`, `auto_edit`, ...; Yume accepts edits on its own |
| Full access | `--dangerously-skip-permissions` | `never` / `danger-full-access` | `yolo`, `bypassPermissions`, `auto`, ...; Yume accepts everything |

The first mode the agent offers from the candidate list wins. The model is set with `session/set_model` or the `model` config option.

Reasoning effort, only where the agent really has one:

| Agent | Levels | Sent as |
| --- | --- | --- |
| Claude Code | `low`, `medium`, `high`, `xhigh`, `max` on every model | `--effort <level>` |
| Codex | per model: `supported_reasoning_levels` of `models_cache.json` (what `model/list` returns) | `effort` on `turn/start`; headless: `-c model_reasoning_effort=<level>` |
| Antigravity | per model: `agy models` lists one id per level (`gemini-4-neon-high`), shown as one model with its levels | `thought_level` config option, after the `model` one (`session/set_config_option`) |
| Cursor Agent | only if its ACP session offers a `thought_level` option | same as Antigravity |
| Gemini CLI | none: its ACP session has no thinking option | picker hidden |
| Mistral Vibe CLI | model and thinking options advertised by the ACP session | `session/set_config_option` with `model` and `thinking` |

`Thread.effort` is null for the agent's own setting; `Settings.defaultEffort` seeds new threads. `effectiveEffort` (protocol) sends the chosen level when the model has it, else the closest lower one, else the closest higher one, never a level the model lacks. The levels an ACP session reports are remembered per model (`models.efforts.<agent>`). Database v4 adds `threads.effort` and splits old Antigravity per-level model ids into model plus effort.

### ACP (`src/providers/acp.ts`)

JSON-RPC 2.0 over stdio, one line per message. Yume advertises no delegated file system or terminal (`fs` and `terminal` set to `false`): the agent reads and writes files itself. `session/update` notifications (`agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`, `usage_update`) become Yume events, and ACP diffs (`oldText`/`newText`) are converted to unified diffs. For `session/request_permission`, Yume always answers with an `optionId` offered by the agent, picked by kind (`allow_once`, else `allow_always`; `reject_once`, else `reject_always`), or `cancelled` if the turn is interrupted. Interrupt: `session/cancel`, then the process is killed after 5 s.

Mistral Vibe CLI uses `vibe-acp` for detection and turns. Yume checks for `cli_oidc` through `_auth/status` before opening a session, and omits `MISTRAL_API_KEY` and `VIBE_AUTH_MECHANISM` from the child environment. Vibe stores sign-in credentials through `vibe --setup`. The desktop can force a detection pass with `providers.list { refresh: true }`. On turn completion, Yume closes the agent's input and gives Vibe time to flush the session before reaping the process.

### Codex app-server (`src/providers/codex-app-server.ts`)

`initialize` → `initialized` → `thread/start` (or `thread/resume`) with `cwd`, `model`, `approvalPolicy`, `sandbox` and the MCP servers → `turn/start` (with `effort` when one is set). The notifications `item/started|completed`, `item/agentMessage/delta`, `item/reasoning/*Delta`, `turn/plan/updated` and `thread/tokenUsage/updated` feed the thread; `turn/completed` ends the turn. The requests `item/commandExecution/requestApproval` and `item/fileChange/requestApproval` become approval cards (`accept`, `decline`, `cancel`). Interrupt: `turn/interrupt`.

### What Yume takes from T3 Code

Studying how T3 Code works shaped a few decisions. They are reimplemented here from scratch, with no code copied:

- Talk to each agent through its server protocol instead of parsing its text output (app-server for Codex, ACP where available).
- Inject MCP servers per session instead of editing the user's agent config.
- Route approvals through the agent's own native permission requests.
- Offer a message queue with steering when a message arrives during a turn.

Other notes:

- `classifyTool()` sorts each tool call (read, search, command, edit, web, MCP, sub-agent, ...) and computes a unified diff for edits. Paths are shown relative to the thread directory.
- Process launch: **pipe** mode by default (reliable JSON, no ConPTY reflow on Windows), **pty** as an option. Executable resolution works on Windows (`PATHEXT`, `cross-spawn`), and the whole process tree is stopped (`taskkill /T` or the process group).
- Antigravity (ACP) and Codex (app-server) are tested against the real CLIs: approval, denial, resume, Yume's MCP server, interrupt. Gemini CLI and Cursor Agent use the same ACP client, covered by a fake ACP agent; they have not yet been run for real on the development machine.
- "Dream (demo)" provider: simulates reads, commands, edits, approvals and compactions to work on the UI without any quota. In a worktree thread it really writes files, differently for each of its models, so there is something to compare and merge. Only with `--mock` (or `YUME_ENABLE_MOCK=1`): the app never lists it.

## Approvals

Every request goes through `TurnRunner.requestApproval()`, which adds a card to the current message and waits for `approvals.respond` (UI) or `respond_approval` (MCP). Claude Code asks Yume's MCP server through the `approval_prompt` tool (the call carries the `x-yume-thread` header). Codex and ACP agents send their own JSON-RPC requests. If the turn is interrupted, pending requests are denied as expired.

An agent that calls Yume's MCP server from a thread never gets more freedom than that thread has: it cannot start, change or write to a thread in a freer mode, and only answers the requests of its sub-threads. A client without a thread, the user's own assistant, has no such limit.

Every client knows what waits in every thread without polling: it reads `approvals.list` when it connects, then the global `thread.approvals` event carries the requests left in a thread each time one is asked, answered or expired. The app shows those of the threads out of sight in the bottom right corner (`ApprovalCards.tsx`), never the one on screen: the oldest as a card and the others behind a count, up to three cards where they stand beside the text, the count alone over a panel or in a thread with no room to spare; the sidebar badge and the notifications read the same list.

## Queue and steer (`src/turns.ts`)

A message sent during a turn goes into the thread's queue (`auto` or `queue`). The queue drains when the turn completes, not after an interrupt or an error. `steer` puts the message at the head of the queue and interrupts the turn, which ends with `_Steered to a new message._` before the message is sent. A plain interrupt ends the turn with `_Interrupted._`. `threads.promote` does the same as `steer` for a message already in the queue, attachments included. The queue lives in memory and does not survive a daemon restart. Archiving a thread stops its turn and keeps its queue, which is there again when the thread is reopened.

## Context and compaction

`Thread.sessions[agent].context` holds what the agent last said about its window (`usedTokens`, `windowTokens`, `compactAt`, and `fixed`, the tokens sent with every request). It follows the session: another agent has its own, and a rewind drops it. Agents report it as a `window` event:

| Agent | Source | Compacts on request |
| --- | --- | --- |
| Claude Code | `get_context_usage` control request, written before each message (no model request), then `message_delta.usage` of the main thread's requests | `/compact` as the message of a `--resume` run |
| Codex app-server | `thread/tokenUsage/updated`: `last.totalTokens` and `modelContextWindow` | `thread/compact/start` after `thread/resume` |
| ACP agents | `usage_update`: `used` and `size`, when they send it | no such request in the protocol |

`TurnRunner.compact` holds the thread like a turn, with the status `compacting` and no message being written. Messages sent meanwhile are queued and go out right after; **Send now** or a cancel stops the compaction, and the session stays as it was. Once done, a `system` message with a `compaction` part marks the place in the thread. With `Settings.autoCompact`, it starts by itself after a completed turn when the context passes 80% of `compactAt` (else of the window) and nothing is queued; if that fails or frees too little, it waits for the user to ask. A compaction the agent decides on during a turn shows as a `compaction` part of its reply. MCP clients see a compacting thread as `idle`: it takes messages.

## Worktrees and Git (`src/git.ts`)

- Creation: `git worktree add -b yume/<title>-<id6> <data>/worktrees/<project>/<branch> HEAD`. The thread stores `worktree { path, branch, baseRef }` and its `cwd` points inside the worktree. When a path gets longer than Windows allows, `core.longpaths` is turned on in the repository and git tries again: set for Yume alone, the git an agent runs there would take these files for deleted.
- Checkpoints (`src/checkpoints.ts`): before each turn of a thread in a worktree, its files are saved as a commit under `refs/yume/checkpoints/<thread>/<turn>`, through a copy of the worktree's index, so only what changed is read. The commit names what git could not read, which a rewind then leaves alone. A rewind removes what is new, rewrites what differs and touches nothing else.
- Closing (`threads.settle`): stops the turn and the terminal, archives the thread and, if asked, removes the worktree directory. The branch is kept, and gets what was not committed (not what git ignores); when that fails, or when the worktree is on another branch with changes, the thread is not archived and the answer says why.
- Deleting (`threads.delete`): the worktree, its branch (merged or not), the checkpoints and the attachments go too. The folders first move to `<data>/.trash`, all of them or none (`src/trash.ts`). If a program still uses one, nothing is deleted and the answer says which folder to free. Only once the row is gone are they emptied, in the background; if Yume closes in between, the next start puts back what belongs to a thread that is still there and empties the rest. Nothing outside the data folder, or behind a link, is ever moved. The branch goes when it is surely the thread's: checked out in its worktree, still on the commit where archiving left it (`worktree.head`), or held by another branch. Otherwise it stays, as does another branch checked out in the worktree, or the thread's own if the project folder is on it.
- A thread's `updatedAt` is the date of its last activity, which orders the sidebar: renaming, archiving, reopening or changing its settings leaves it alone.
- Reopening (`threads.update` with `archived: false`, `reopen_thread` over MCP): a worktree removed meanwhile is checked out again from its branch, so the thread never moves to the project folder. Whatever was left in its folder is set aside first, as `<folder>-old-<time>`, and remembered (`worktree.aside`) so that it goes with the thread.
- Status: `git status --porcelain=v2 -z` + `git diff --numstat -z HEAD`. Diffs are against `HEAD`; untracked files are compared with `/dev/null`. On Windows, new files named after a device (`nul`, `aux.c`) are left out: git lists them but cannot read them. When git refuses the repository (`safe.directory`), `refusal` holds its reason.
- `git.changed` is published after each edit or command tool and at the end of the turn. The panel also refreshes every 4 s.

## Import from T3 Code (`src/t3`)

`t3.status` counts the threads T3 Code left on the daemon's machine (`T3CODE_HOME`, else `~/.t3`), `t3.import` brings in those that are not here yet. Its database is opened read only.

- `read.ts` reads `userdata/statev2.sqlite`: typed items (messages, thinking, commands, edits), without the turns that were rolled back; a fork begins with the turns of its source. An older `state.sqlite`, and the threads T3 Code has not converted from it, only give messages and attachments.
- `convert.ts` turns the items into messages: everything between two messages of the user is one reply. Tools go through `classifyTool()`, like those of a live agent.
- `import.ts` writes each thread in one transaction, with its own dates. Its id is derived from T3 Code's, so importing again never makes a double. Settled threads are archived. Projects match on their folder.
- Claude Code (when its session file is still there) and Codex resume their session. Any other thread starts a new one and gets the conversation, as after a switch of agent.
- A T3 Code worktree becomes the folder of the thread (`cwd`), not its `worktree`: Yume never removes it.

## Compare (`src/compare.ts`)

The same task given to 2 to 4 agents, then one of them kept. A contender is a normal thread in its own worktree, so approvals, queue, terminal and Git work on it as anywhere: `CompareService` only knows which threads go together.

- **Storage**: no table of its own. The `settings` row `compare.<projectId>` holds the comparisons of a project: title, thread ids in the order they were picked, branch and commit they started from, and the thread kept, if any. Every change is broadcast (`compare.updated`, `compare.deleted`). A deleted thread leaves its comparison, which ends when a single one is left; removing the project forgets them all.
- `compare.start` reads the commit once, creates the worktrees one after the other from it, then sends the message to all. If one cannot be created, those already made are dropped with their branches.
- `compare.changes` and `compare.diff` read each contender against the starting commit, committed or not. Once its worktree is removed, they read its branch.
- `compare.keep` goes through the same merge as the Changes tool. The project folder is checked first (right branch, nothing uncommitted), then the contender's pending changes are committed, then its branch is merged. A conflict aborts the merge.
- `compare.settle` archives contenders. A contender whose pending changes cannot be committed is archived all the same, but its worktree stays and the answer says why.

In the app, `CompareView` shows a column per contender (`CompareColumn`), or the files they touched (`CompareFiles`) with the diff of each. The composer takes a `target` in place of the open thread, on the home screen and under the columns. A contender is drawn as a phase of the moon (`Phase`), by its place in the comparison.

## Interfaces in a reply (`src/chat-ui`)

An agent can draw a small interface in its answer: a fenced block named `ui`, holding an HTML fragment. It is only text, so it works with every agent, streams, and is stored, copied, exported and handed to another agent as it was written.

- **Frame** (`src/frame.ts`): `/frame/ui` is a shell that holds `/frame/ui/page`, sandboxed, without an origin nor any request allowed. The app and the page only exchange the messages of `protocol/src/frame.ts`. `DaemonInfo.frame` tells the app it can use it; with an older daemon the block stays code.
- **Page** (`page.ts`): each `render` parses the fragment so far and compares it with the previous source, not with the live document, so only what the agent added is touched and what the user changed stays. A style or a script without its end is held back, and scripts run once, when the block is closed. It runs in the browser: its functions are sent as source text and may only use each other.
- **Look** (`style.ts`): plain elements are styled, in a CSS layer that anything the agent writes overrides, with the colors and the fonts the app posts. `chart.ts` and `tabs.ts` add `<y-chart>` and `<y-tabs>`.
- **Answers**: `data-send` on a button or a form, or `yume.send`, becomes a message of the user, only right after a click or a key in the frame and one per second at most. The message carries the name of the interface it was sent with (`answerTo`, kept as an `answer` part), so the thread shows where it comes from and the agent is told. The page is given back these messages only (`answersTo`), never the rest of the conversation: it shows as sent after a restart, and can be answered again after a rewind.
- **Teaching**: one line in the MCP instructions of a thread's agent, and the `chat_ui_guide` tool, which answers with `guide.ts`. A Baku has the tool too, and its brief names it. Agents run without Yume's MCP server (headless fallbacks) are not told.

In the app, `ChatUi.tsx` creates the frame when the block is less than a screen away and keeps it from then on. Heights are remembered while the app runs, and the scroll position is corrected when a block out of sight takes its size. The words of an interface are mirrored in an invisible text, for the search of the thread.

## Terminal (`src/terminal.ts`)

One shell per thread, started in the thread's `cwd` (`YUME_SHELL` or the machine's shell). It survives closing the panel; on reopen, the daemon sends back the last 256 KB. Without node-pty, it falls back to pipes with local echo, and `Ctrl+C` is forwarded to child processes.

## Settings, no project mode, models and usage

- **Settings** (`src/settings.ts`) live in the daemon's SQLite `settings` table (key/value): enabled agents, default agent, mode and effort, pinned models, saved prompts (`prompts`, offered by "/" in the composer), the no project folder. `settings.get` / `settings.update`; changes are broadcast (`settings.updated`). Language and sky are per device (localStorage).
- **Projects**: `projects.update` renames one; `projects.delete` stops its turns and terminals, then deletes its rows (threads and messages cascade). It never touches the disk: the folder, the worktrees and the attachments stay where they are (`test/daemon.test.ts` checks it). The built-in scratch project can be neither renamed nor removed. A `ProjectGate` (`src/project-gate.ts`, shared as `turns.gate`) keeps a removal apart from the work on the project, over WebSocket and MCP alike: once it starts, new turns, threads, settles, deletions and terminals on that project get `conflict`, and the removal waits for the ones already in flight. Creating a sub-agent holds both its project and its parent's (taken at once, in a fixed order). A worktree made for a thread that cannot be saved (removal started meanwhile, parent thread deleted, insert failed) is dropped with its branch. The thread row and its project's `updated_at` are written in one SQLite transaction.
- **No project**: `threads.create` without `projectId` uses a built-in scratch project (`scratch: true`) created on first use. Its path follows `scratchDir` (default `os.homedir()`). Worktrees need a real project.
- **Model names**: Claude aliases (`opus`, `sonnet`, ...) are mapped to the full id the CLI reports at `init` and remembered (`models.resolved.<agent>`); ACP agents return their models on `session/new` (`models.offered.<agent>`). `prettyModelId` turns `claude-opus-5-5` into `Claude Opus 5.5`. Built-in fallbacks are only used until the CLI has spoken. Claude Code also keeps the models of the signed-in account in `~/.claude/cache/model-catalog/` and refreshes them itself: `src/providers/claude-catalog.ts` lists them by exact id, so a new model needs no new version of Yume. The format is undocumented, so an unreadable file only leaves the aliases. An alias becomes a mark (`alias`) on the model it runs, and threads that use it keep following it. New threads start on the newest Opus of that list (`newestOpus`), or on the `opus` alias without a list; `findModel` resolves an id, an alias or a full name to its entry.
- **Usage** (`src/usage.ts`): Codex `account/rateLimits/read` on `codex app-server`, Antigravity `agy usage --json` (both free, cached 60 s), Claude Code `rate_limit_event` during turns or a tiny Haiku request when the user clicks Check. Gemini CLI and Cursor Agent expose nothing: status `unsupported`. Claude Code also reports limits that only count some models (`usageScopes`) under an opaque id; the name is learned from the first turn that counts toward it (`quota.scopes.<agent>`). The Limits view compares what is left with the time left in the window (`quotaPace` in the app): a mark on the bar shows what an even use would leave. Each turn's tokens go to `usage_log` (sums of the last 5 hours and of the last 7 days, counted in the time zone the app sends).
- **Usage report** (`usage.report`): each turn writes one `usage_log` row per model it used (Claude Code reports a split per model in `modelUsage`), with `turn_id`, uncached input, output, cache reads and cache writes kept apart (migration 5). The parsers share one reader (`src/providers/tokens.ts`): OpenAI and Gemini count cached tokens inside the input, so they are taken out; reasoning reported apart (Antigravity, ACP) counts as output; Codex app-server totals are cumulative per thread, so a turn is the last total minus the one before it, and reports that name another turn (a late one from the previous turn) are dropped. Claude Code's cost and `modelUsage` cover the whole session on every resume: the last totals stay in `Thread.sessions` and `turnShare` takes them out. The report covers 24 hours, 7, 30 or 90 days, or all time, in slices of the reader's time zone, which the app sends (`src/slices.ts`): hours, days, then weeks and months as the history grows, so an answer never holds more than about a hundred. The daemon works out where each slice starts, daylight saving included, and SQLite sums the rows between two starts. Totals are input, output, cache reads and cache writes everywhere: the figures and the Limits line show the same number for the same 7 days. Apps up to 0.5.0 call `usage.models` instead, which answers with the totals of the same report.
- **Usage screen** (`components/usage/`): `summarize` (`lib/usage.ts`) works out every figure from the report without the hidden agents, so the filter and the switch between cost and tokens ask the daemon for nothing. The chart is a slider over the slices: its value reads out what the tooltip shows, and the breakdown by day is its table. Each agent has its color in `tokens.css` (`--agent-<id>`, two sets); any two can touch in a stack, so they were checked by pairs for color blind eyes. While another period loads, the previous one stays, faded.
- **API cost estimate** (`src/pricing.ts`): public list prices per million tokens (Claude, OpenAI, Gemini), dated (`PRICES_AS_OF`), with prices that change on a known day kept per period. `officialModel()` maps what agents report (aliases, dated ids, `[1m]` or effort suffixes, Bedrock and Vertex prefixes) to a priced name. Models this version does not know get their price from the public models.dev list (`src/price-feed.ts`: read once a day, kept in the database, off with `YUME_NO_PRICE_FEED=1`); the built-in prices always win. Anything else stays unpriced and is shown as such, never guessed. A cost the agent reports itself (Claude Code `costUSD`) wins over the estimate. When a turn reports a total and its models do not all carry their own cost, the models without one share what the others leave, in proportion to their list price (or their tokens when a price is unknown), so the reported total is kept. The UI labels it an estimate of what the same tokens would cost on the API, not a bill.

## Desktop i18n and What's new

- `apps/desktop/src/i18n/`: `en.ts` is the source, `fr.ts`, `de.ts`, `es.ts` implement the same `Messages` type. `useT()` in components, `getT()` elsewhere. To add a language: copy `fr.ts`, translate, add one line to `LOCALES`.
- `lib/whats-new.ts`: the version comes from `package.json` (`__APP_VERSION__`). The decision is taken in `boot()`, before the daemon answers, and the popup also renders over the startup and connect screens. Versions in `RELEASES` newer than `yume.seenVersion` (and at most the app version) are shown. Computing them writes nothing: the version is stored, with a fingerprint of its notes (`yume.seenNotes`), only when the popup is dismissed, so a start that could not show it (another panel open, app closed early) keeps it. With a screen or the MCP window open, the notes wait for it to close (`WaitingReleases`), so Escape never closes two panels at once. A device with no trace of an earlier run waits for the daemon's history: none means a fresh install, nothing shown. A preview build of the same version with other notes shows them again. Unit tests: `apps/desktop/src/lib/whats-new.test.ts` and `src/state/store.test.ts`. For a release: add the version to `RELEASES` and its notes to `whatsNew.notes` in every language (the tests check both, and that the app, Tauri shell and daemon versions match).
- `components/ContextMenu.tsx`: the WebView menu is blocked everywhere (`contextmenu` on `document`). Rows open their own entries with `openContextMenu` (threads, projects of the home screen's picker, terminal); fields and selected text get Copy, Cut, Paste, Select all. While it is open, the menu owns the keyboard (`lib/context-menu.ts`): Enter never reaches the field behind it, so a draft is never sent by mistake. Cut deletes only once the clipboard holds the text. The clipboard goes through `tauri-plugin-clipboard-manager` in the app, the web API in a browser (`lib/clipboard.ts`).
- Radii come from one scale in `packages/ui/src/tokens.css`: `rounded-icon`, `rounded-chip`, `rounded-control`, `rounded-bubble`, `rounded-panel`, and `rounded-full` for pills and round buttons.

## MCP

- **Client** (`src/mcp/manager.ts`): connects declared servers (stdio or Streamable HTTP) with `@modelcontextprotocol/client` v2, lists their tools and tests them. Enabled servers are passed to agents that can receive them.
- **Server** (`src/mcp/yume-server.ts`): stateless Streamable HTTP on `/mcp`, `Authorization: Bearer <daemon token>`. Nineteen tools for a remote assistant (listed in the README), plus `approval_prompt`, reserved for agents. Lists and reads are paged with opaque cursors. Waits are bounded (90 s by default) and return the thread state (`running`, `waiting_approval` or `idle`), the last reply, the queue and pending approvals. A thread created by an agent over MCP becomes a sub-thread of the agent's thread. A thread cannot wait on, settle or steer itself.
- **Remote access**: `YUME_PUBLIC_URL` / `--public-url` declares the public address (Tailscale, Cloudflare, reverse proxy). It is returned in `DaemonInfo.publicMcpUrl` and shown in the MCP screen's Grok Bot and OpenBot section (URL, `Authorization: Bearer` header, generic `mcpServers` config) next to the Tailscale Funnel, Cloudflare, VPS (Caddy) and SSH recipes (`apps/desktop/src/lib/remote-access.ts`). The SSH recipe always gives the local end of the tunnel. The token shows as dots, plus its last 3 characters only when it has 16 or more.

## Bakus (`src/baku`)

A Baku is a row (name, look, job, trust), a folder in `~/.yume/bakus/<id>` (browser profile, files, last picture of its screen) and one thread that carries its id. Everything else about threads (turns, queue, approvals, context) works unchanged on that thread; the app lists it with the Bakus instead of the sidebar, and it cannot be deleted, archived or compared on its own. The whole feature sits behind the `bakus` setting: off, no browser runs and no routine starts.

- **Browser** (`chrome.ts`, `browser.ts`): the Chrome, Edge, Chromium or Brave of the machine, spoken to over the DevTools protocol through a **pipe**, so no debugging port is opened. Headless at 1280x800, or a real window for the sites that refuse a hidden browser. A browser nobody uses closes after 5 minutes and comes back where it was; at most 6 are open at once. For a sign-in by hand, the same profile opens in an ordinary window without any automation, then the driven browser takes over again. Deleted folders first move to `bakus/.trash`, so nothing opens a half deleted profile; what is left there goes at the next start.
- **Pages as text** (`page-script.ts`): a script in an isolated world turns the page, its frames and shadow roots into lines, with controls written `[12 button "Send"]`. After an action the Baku only gets the lines that changed, which keeps a long visit cheap; `screenshot` is there for the rest.
- **Tools** (`tools.ts`): the agent gets its own MCP server at `/mcp` instead of the one that drives threads, and none of the user's other servers. Claude Code and Codex also go without a terminal and without the servers and accounts of the user's own configuration (`TurnContext.confined`), so a page that talks a Baku into something leaves it little to do it with. ACP agents cannot be told to drop theirs: they ask before each command and each edit, and only edits of the Baku's own folder go through on their own. None of them writes the files an agent takes orders or settings from (`AGENTS.md`, dot folders, see `providers/edits.ts`). A CLI that only has a headless mode cannot be held this way and is refused, except Claude Code.
- **Consequences** (`gate.ts`): before a click, an Enter or a yes to the page's question, Yume works out what it would do from the label (in the four languages of the app), the form around it and what the Baku declared, and keeps the most serious reading. Buying always asks; sending, publishing, deleting and accepting ask unless the Baku is trusted, or when another Baku wants them. The question is an ordinary approval request; once answered, what it was about must still be there. "Always here" remembers one kind of action on one site, listed in the Baku's settings (`bakus.allowed`), where it can be taken back; it does not cover what another Baku wants. The gate reads words, so it can miss a button that says nothing of what it does: it guards against surprises, it is not a wall.
- **Two pairs of hands**: `bakus.hold` gives the mouse to the user. Actions of the Baku queue behind it, and `bakus.input` only counts while the user holds it. An action belongs to the turn that asked for it: once that turn is stopped or steered, it is refused. A message of the user gives the mouse back; a routine or another Baku waits for it, up to 5 minutes after everybody stopped looking. `hand_over` is the Baku asking for the user's hands.
- **Live screen**: `bakus.watch` streams the front tab as JPEG frames (`baku.frame`) to the clients that watch, one at a time, each acknowledged before the next.
- **Routines** (`schedule.ts`): checked every 15 seconds. A `watch` routine loads its page in a tab of its own and compares the text: the agent only runs when it changed. An answer that is exactly "Nothing new." shows as one quiet line and notifies nobody.
- **Brief** (`brief.ts`): the job, the memory and the routines go in front of a message when a session starts, and again whenever they change.
- **On a server**: a remote daemon only lets a Baku reach public addresses. Every request of a page, a frame or a worker is checked, redirects included, so it cannot be sent to look at the machine it runs on. Two ways around remain: WebSockets, which the browser does not submit to the check, and a name whose address changes between the check and the connection.

In the app, `state/bakus.ts` holds what the threads do not say (looks, browser states, what each one last said), and `components/baku` draws the den, the room and the Bakus themselves.

- **Strip** (`BakuStrip.tsx`): the heads in the sidebar, in one row of a fixed height, each with its state and a click away from its room. Those that do not fit are behind "+N", which opens the den; the one whose room is open always keeps its place.
- **Asked from elsewhere** (`lib/errand.ts`, `Perch.tsx`): a message that starts with "@" and the name of a Baku goes to the conversation of that Baku instead of the thread. `recipientOf` reads it from the text of the draft, so nothing else has to remember who it is for. What was asked is an errand: the composer it left from and the ids of its turns, kept in the browser. The Baku sits on the edge of that composer until the user closes its answer, and what it shows is read from its thread each time. A message sent to a busy Baku waits in its queue; `QueuedMessage.turnId` tells in advance which turn will answer it.
- **Two sizes**: `BakuFace` is the head alone, for rows, headers and the strip. `BakuFigure` is the whole animal where there is room for it: painted layers (tail, body, ears, head, trunk, paw) that each turn around their own joint, with the eyes and the mark drawn over them in SVG. All positions are shares of the stage, so it scales with its box.
- **Moods** (`moodOf` in `lib/baku.ts`, the animations in `baku.css`): awake it breathes, blinks and tilts its head; busy it reads while small dreams fly into its trunk; asking it raises a paw; watching (the user has the mouse) it sits back; asleep it curls up on its cloud. A finished job or a pat makes it hop. Only transforms and opacity move, so the compositor does the work, and `prefers-reduced-motion` leaves a still picture.
- **Pictures**: the paintings are in `assets/baku`, in indigo. `node scripts/baku-art.mjs` (needs Chrome or Chromium, `CHROMIUM_PATH`) dyes them in each coat of `coats.json` and writes the pictures of `apps/desktop/public/bakus` with their layout (`puppet.json`). Run it again after a change to a painting, a coat or the order of the coats, and commit what it writes.

## Artifacts (`src/artifacts.ts`)

A page, a drawing, a document or a piece of code that an agent makes beside the conversation, and keeps improving. An artifact belongs to a thread and is deleted with it; rewinding the thread keeps it. Every version is a row with its whole content, and restoring one writes it again as a new version.

- **Tools** (`mcp/artifact-tools.ts`): `create_artifact`, `update_artifact` (exact replacements, all or none, or the whole content) and `read_artifact`, on Yume's own MCP server for an agent working in a thread. They touch nothing of the user's, so no mode asks before them: `--allowedTools` for Claude Code, `approval_mode` in the server's configuration for Codex, an answer on the spot for ACP agents. A thread only changes its own artifacts. The call is kept in the thread under one name for every agent and without the content, which would otherwise be stored twice and sent again with each message.
- **In the thread**: a reply holds a part per artifact it made (id and version), drawn as a card. The app reads the content on its own (`artifacts.get`) and keeps the last few. The preview of a page is live, so it only runs near the screen; a drawing is an image, which runs no script.
- **Sandbox** (`src/frame.ts`, `components/SandboxFrame.tsx`): pages and drawings run in a document without an origin, inside another one the daemon serves on `/frame/artifact`. They cannot send requests, open the app's data or navigate away; scripts, styles and fonts may come from cdnjs and Google Fonts. The page and the app only exchange the messages of `protocol/frame.ts`: a link is opened by the system browser after a click, and Escape gives the focus back.
- **Panel** (`components/ArtifactsTool.tsx`, `state/artifacts.ts`): opens by itself with an artifact made in the thread on screen, once per thread. It follows the latest version until an older one is picked. Each version gets a new frame: the scripts of the last one would still be running in the old one. With a daemon that has no `frame`, the code shows instead of the page.

## Designs (`src/design`)

An agent that draws from memory gives everybody the same page. The `design` template of an artifact makes it learn first and look afterwards, with three tools of `/mcp` (`src/mcp/design-tools.ts`) that only the agent of a thread gets.

- **Library** (`library.ts`, `library/`): `design_skill` gives the guide, nine short files, and `design_example` gives eight complete pages with the reasons behind them. Both are read from disk next to the module; `scripts/bundle.mjs` copies the folder into `dist`. An example is held to what the guide asks, and a test fails if one of them gets a remark.
- **Remarks** (`review.ts`, `css.ts`): the answer to creating or updating a design lists what its source already shows: weak contrast, no phone layout, no visible focus, motion without its reduced version, the usual signs of a generated page. At most ten, what keeps the page from working first. They come from reading the CSS, not from a browser, so a check stays silent when it cannot know, for example over a picture.
- **Pictures** (`look.ts`): `look_at_artifact` opens the artifact in a headless browser of the machine, inside the same frame and policy as in the app, at 1280x800 and 390x844, and returns the pictures with the script errors and the files the policy refused. The browser is shared, has a profile of its own, and closes after a minute. Without a browser the tool says so and the agent goes on without pictures.
- **Asking for one**: `design` in `threads.send` and `compare.start` says what is wanted (`DESIGN_KINDS`). The daemon adds the request after the text for the agent only; the message keeps a `design` part, which the app shows and a rewind gives back.

## Finding agent CLIs (`src/providers/resolve.ts`, `process.ts`)

- At startup, and again when a command is missing, `augmentPath()` completes `PATH`: on Windows with the User and System PATH from the registry (the desktop app may start the daemon with a partial one), then on every OS with the usual install folders that exist (`~/.local/bin` for the native Claude installer, npm, pnpm, nvm, fnm, Volta, Scoop, bun, Yarn, WinGet links, Cursor and Antigravity folders).
- `resolveCommand()` looks in `PATH`, then those folders, then `where.exe`. On Windows only `.exe`, `.cmd`, `.bat` and `.com` count (in that order): the extensionless npm shim is a sh script.
- `spawnCommand()` is the only way agents are launched: `.exe` directly; an npm or pnpm `.cmd` shim is unwrapped into `node <script>` (no cmd.exe, so prompts pass untouched); other batch files go through `cmd.exe /d /s /c` with quoted arguments. Always `windowsHide`. Detection resolves again each time, so a CLI installed while Yume runs is picked up.
- The logic is pure (platform, env and file system injected) and tested for Windows on any OS (`test/windows-cli.test.ts`).

## Phones and browsers

The daemon serves the built app (`src/web.ts`), so the interface has one code base. `pnpm -r build` copies `apps/desktop/dist` to `dist/web` next to the bundle; without it the daemon serves no page and `DaemonInfo.web` is false.

- **Served files**: only what a build is made of, never outside its folder, with a content security policy of their own and no framing.
- **Reaching it**: `tailscale serve` gives HTTPS, which the client needs to sign the challenge. The daemon keeps listening on `127.0.0.1` and never configures Tailscale: `src/tailscale.ts` only reads `tailscale serve status --json` to find the address that leads to its port.
- **Pairing** (`src/pairing.ts`): a connected client asks `pairing.start` for a code, good once, for 10 minutes and five wrong tries, kept in memory. The QR code holds `https://<address>/#pair=<code>`; the fragment never reaches a server. `POST /pair` trades the code for the token, which the app then keeps like any saved connection.
- **Origin**: besides the usual ones, an `https://*.ts.net` page is accepted when its host is the `Host` of the request, which `tailscale serve` preserves. Requests marked `Tailscale-Funnel-Request` get neither the page nor a code, and do not pass this rule.
- **In the app**: under 768 px (or a short touch screen) `PhoneShell` shows one screen at a time, the thread list or what was opened from it. The `phone:` Tailwind variant and `lib/phone.ts` share that query. The desktop window is never that small.
- **Installed app**: `public/manifest.webmanifest` and a service worker (`pwa/service-worker.js`, filled in by the Vite build) that keeps the shell, so the app opens and says why when the computer is away.

## Mobile app (`apps/mobile`)

The same protocol as the desktop app, with a key per phone and other ways to reach the daemon.

- **Devices** (`src/devices.ts`, table `devices`): `POST /pair` with a `device` (name, platform) gives a random 256-bit key and its id instead of the token. In the `challenge` frame the phone names the device, and both sides then sign with that key, which is never sent. Removing a device closes its connections with the `unauthorized` code; the phone then says that it has to pair again. `requireOwner` keeps for the token what a phone must not do: start a pairing, open or close the tunnel, remove another device. A phone can remove itself, which it does with its former key when it pairs again. `computerId`, derived from the token, tells it that it is the same computer.
- **Tunnel** (`src/tunnel.ts`): `tunnel.start` opens a gateway, a second HTTP server on a free loopback port that only knows `POST /pair` for a device and `/ws` for a device key, then starts `cloudflared` on it. The daemon's own port is never behind the tunnel, so neither the token, `/mcp`, `/health` nor the web app can be reached from it. It starts with an empty configuration, not to pick up a named tunnel of the user. Cloudflare prints the address before its name exists, for half a minute to several minutes, and a resolver asked too early remembers that it does not: public resolvers are asked until it does, and only then is the state `on`. The tunnel is off at each start of the daemon.
- **Addresses**: `remote.addresses` lists the tailnet, the public address and the tunnel. The app keeps them and tries them in turn. An address is trusted once the daemon behind it proved that it knows the key, so a tunnel address that now belongs to somebody else learns nothing.
- **Presence**: the app closes its socket when it goes to the background, and the daemon pings device connections every 25 s (it also keeps the tunnel from dropping them). A phone without a connection gets notifications.
- **Notifications** (`src/push.ts`): sent by the daemon to Expo's push service for a new request, the end of a turn or its failure, in the phone's language. They hold the title of the thread and its id. Sub-agents only notify for requests, Bakus never.
- **State** (`src/state/store.ts`): one store for the computer in use, filled when the connection opens and kept current by events. Messages are subscribed to per open thread. Streaming deltas are applied in batches (`lib/batch.ts`).
- **Shared code**: what is pure in the desktop app (`lib/work.ts`, `lib/requests.ts`, formats, translations) is imported from `apps/desktop/src`. The colors are in `src/ui/palette.ts`, and a test compares them with `packages/ui/src/tokens.css`.
- **Terminal**: `@xterm/headless` reads the output and React Native draws the lines. The command is typed in a field, where the keyboard of the phone works as usual, with a row of keys above it.
- **Keys and drafts**: the keys are in the Keychain or behind the Android Keystore, and stay on the phone. The rest (list of computers, theme) is in AsyncStorage.
- **Native projects** are generated by `expo prebuild` and not committed: `app.config.ts` holds the configuration, and the version is the one of the desktop app.

## Desktop app (Tauri v2)

- `ensure_local_daemon`: if `/health` does not respond, starts the daemon apart from the app, on Windows with a hidden console that everything it runs shares (`YUME_DAEMON_COMMAND`, else the bundled daemon with `node`, else the repository in development), logs to `~/.yume/daemon.log` and waits up to 15 s.
- The daemon is bundled by `pnpm --filter @yume/daemon bundle` (esbuild, a single file plus native modules for the current platform: better-sqlite3, node-pty). The app must therefore be built on each target OS.
- The bundled daemon must match the app: if the running local daemon reports another version on `/health` (an older install keeps running, it outlives the app), it is stopped and the bundled one started.
- Heavy panels (terminal, MCP, Settings, Usage) are lazy-loaded, then prefetched once the app is idle.
- **Sidebar** (`components/Sidebar.tsx`, `lib/sidebar.ts`): one list of the threads of every project, pinned ones first, then the latest activity. Sub-threads stay under their parent and contenders under their comparison, which unfolds while it is on screen. The project shows in a row's tooltip and in the thread's header. Projects are added, renamed and removed in the picker of the home screen (`Welcome.tsx`), which the palette opens too.
  - While the pointer or the keyboard moves in the list, the order is held (2.5 s after the last move) and newcomers wait, so no row slips away under a click. `Mod+1..9` and `Alt+Up/Down` follow the rows as they are on screen.
  - `RowList.tsx` draws only the rows in view: all have the same height, so their places need no measure. Rows glide to a new place, except with reduced motion.
  - Archiving (`state/archive.ts`) takes one click on the row, `Mod+Shift+A` or the menu, and keeps the worktree. Sub-threads go along, and Undo brings everything back for 8 s. While an agent works, a second click or press confirms that it is stopped. The archive (`Archived.tsx`) is a line at the bottom that rises as it opens, up to 60% of the height, and is hidden while empty.
- **Conversation** (`components/MessageView.tsx`, `Markdown.tsx`, `Work.tsx`, `lib/work.ts`): the reply is the only thing at full strength; what the agent did to get there stays in a quiet line between two texts.
  - `groupParts` gathers thinking and tool calls in a row. The line names the step under way, then counts what was done ("Read 2 files, ran 1 command", the lines changed, the failures). A click opens the steps, and each step its output; a single call opens at once. What failed or was refused is not counted as done.
  - A question waits in a card that shows the call it is about: the command, or the change. Once answered it is a word on that call. The question names it (`toolId`); without that, in older conversations, the two are matched by command, then by title. The questions of a Baku stay cards.
  - A link to a file of the thread, absolute or not, with a line or not (`fileIn` in `lib/paths.ts`), opens it in the Files tool. One that leads elsewhere on the disk is plain text.
  - Titles come from the daemon as "Verb · target" (`classifyTool`, `describeReading` for what Yume gives its agents to read) and the verbs are translated in the app.
  - The last line of a reply keeps its height from start to end: who is working and since when, then Copy and how long it took. The end of a reply never moves the text above.
  - While a reply is written, `lib/streaming.ts` closes what its end leaves open (bold, code, a link) and holds what has only begun (a fence, the first lines of a table, the mark of an item), so nothing shows as text for an instant and then changes shape.
  - Replies are set at `--text-md` (15 px) and every other size of `.yume-prose` follows it, so a column of a comparison only changes that token. Code sits on paper with tones mixed from the theme's inks; the night sky is kept for terminals.
- **Tools panel** (`components/ToolsPanel.tsx`): a resizable column at the right of a thread with four tabs, Files, Browser, Changes (Git) and Artifacts, plus the terminal toggle. Shortcuts: `Ctrl+Shift+E` files, `Ctrl+Shift+B` browser, `Ctrl+Shift+G` changes, `Ctrl+Shift+P` artifacts (each one closes the panel when its tool is already in front), ``Ctrl+` `` terminal. Files, browser and artifacts stay mounted once opened, so a page or an open folder survives a tab switch. The 0.2.2 Git panel flag is migrated (`yume.panels`).
- **Files** (`files.list`, `files.read`, `src/files.ts`): paths are relative to the thread's folder (its worktree when it has one) and stay the ones the user navigated: a link keeps its own name in every path the daemon answers. Absolute paths, drive letters, `..` and NUL are refused; then each step of the path goes through `realpath` and must stay inside the folder's real path (a link that leads out is listed as `outside` and never read). A link back to a folder on the way (or a bind mount of it, by device and inode) is listed as `loop` and never expanded, and a path that goes around a loop is refused; the tree also stops at a folder already on its branch and at 48 levels, whatever a daemon answers. Pipes, sockets and devices are listed as `special` and never opened: only regular files are, with `O_NOFOLLOW` and `O_NONBLOCK`, then the open handle must be a regular file with the same device and inode as the path resolved inside the folder (and, on Linux, the path `/proc/self/fd` gives for it), so a link swapped in meanwhile cannot lead out. A folder is opened the same way (without following a last link) and checked before it is read: on Linux its names and entries are read through the open handle (`/proc/self/fd`), so a swap at any moment cannot make another folder the one read; on macOS its names are read through `/dev/fd`, a copy of the handle, while kinds and sizes are read by path and every step of the path is checked again afterwards. Windows has no way in Node to read a folder from a handle: there every step of the path (a folder, not a link, same device and inode) is checked before and after reading, which catches a swap still in place when the read ends but not one undone during it. Files are protected on every system, by the checks on the open handle. `.git` is hidden, a folder lists at most 2000 entries. Previews: text up to 512 KB (cut on a UTF-8 boundary), images up to 4 MB as data URLs, binary detection on the first 8 KB. Highlighting runs in the app with highlight.js (core plus about 30 languages, loaded with the first preview).
- **Browser** (`components/BrowserTool.tsx`, `browser.probe` in `src/browser.ts`): address bar with back, forward, reload and open in the system browser (`tauri-plugin-opener`). A frame never tells why it stays blank, so before showing a page the daemon reads its headers: `X-Frame-Options` or a CSP `frame-ancestors` that refuse framing get a clear message and an "Open in browser" button; no answer gets Retry. The check follows redirects by hand (at most 5), and every hop is checked right before connecting, on its literal IP or on each address its name resolves to. Never reached: link-local addresses (cloud metadata at 169.254.169.254, `fd00:ec2::254`), other known metadata addresses, unspecified, multicast and reserved ranges, also through IPv4-mapped or NAT64 forms. A daemon on the user's computer may also check loopback and private networks (a dev server, a device at home); a remote daemon checks public addresses only, so the check never reads its own machine or its network. A refused address is a `bad_request` error, and the app shows the page without the check. Local pages are only checked by a daemon on the same machine. The app CSP allows `frame-src http: https:`; the frame is sandboxed (scripts, forms, popups, same origin of the page itself).
- Plugins: process (relaunch), updater (release builds), dialog (`open({ directory: true })` for the project folder picker, offered only for a daemon in local mode on a loopback address, so not for a remote one behind an SSH tunnel; the path field stays editable everywhere), clipboard manager (Yume's right-click menu) and opener (http and https links in the system browser). Their permissions are in `src-tauri/capabilities/default.json`.
- Updater (`lib/updater.ts`): only "plugin updater not found" and the matching permission errors mean a build without the updater (local builds), shown as desktop only. Any other error (network, latest.json, signature) is shown in Settings with a Retry button.

## Security

- Random 256-bit token in `~/.yume/token` (mode 0600), constant-time comparison, required on both the WebSocket and `/mcp`. The WebSocket also takes the key of a paired phone, `/mcp` does not.
- Local: listens on `127.0.0.1`. Remote: `--remote`, to be placed behind TLS.
- Browser origins are filtered (Tauri, local Vite, `--allow-origin`, the daemon's own page on `*.ts.net`).
- No global agent config is modified: MCP servers are passed through per-turn temp files.

## Design system (`packages/ui`)

- Colors: sky `#2b62c4`, zenith `#1d4a9f`, cloud `#f7f9fd`, cloud shadow `#d6e1f2`, ink `#0d1f47`. A single warm color, glow `#f5c25a`, reserved for "running" and approval requests. Red and green come twice: `ember` and `leaf` for dots, buttons and tints, `ember-ink` and `leaf-ink` for text on paper (4.5:1 in every theme).
- Themes (`data-theme` on `<html>`, picked under Theme in Settings and remembered): **Blue Sky** (default), **Sunrise** (`sunrise`, mauve and peach), **Sunset** (`sunset`, coral and gold), **Dusk** (`dusk`, indigo night, midnight paper), **Mist** (`mist`, blue gray). Each sky redefines the same tokens (sky, clouds, ink, code, shadows): no neon. The terminal follows the theme.
- The logo (white moon on a cobalt disc) always keeps its original blue. It is painted with fixed colors, outside the theme tokens.
- Type, all bundled (`@fontsource-variable`): **Onest** for the interface, **Fraunces** (soft, no wonk) for a few display lines (home title, panel titles, the usage total, the wordmark), **Geist Mono** for code and paths. Scale in `tokens.css`: 2xs 12, xs 13, sm 14, base 16, lg 19, xl 24, 2xl 30, 3xl 36 px, each with its own line height (1.45 to 1.6 for text, tighter for titles); body text 16 px at 1.6, assistant prose at 1.7.
- Sky: one matte gouache painting per theme (`apps/desktop/public/skies/<theme>.jpg`, 1280x720, kept as delivered), drawn by `components/Sky.tsx` behind the whole window: `cover`, anchored at the bottom so the clouds stay low and the open sky above. The painting's mean color (`themeBackground`) fills the window until it is decoded, then it fades in over the previous one (700 ms, instant with reduced motion). Under the sidebar a shade of the painting's own zenith deepens the lower clouds, feathered to the right, so the white list keeps at least 4.5:1 on every sky. Controls that float on the painting (the sidebar footer, the project and Local or Worktree choice on the home screen) sit on cloud paper pills. Vite serves `public` at the root and copies it unchanged into `dist`, which Tauri embeds; `img-src 'self'` in the CSP covers it.
- Texture: small clouds in SVG (noise + displacement for an irregular edge), rendered once, with no continuous animation.
- Crisp "ink" shadows, midnight blue, cast downward. Radii, one scale for the whole UI (`rounded-*` utilities): icon 6 px (icon buttons, letter tiles, inline code), chip 8 px (fields, text buttons, menu items, tabs, segmented controls), control 14 px (main buttons, cards, code blocks), bubble 20 px (popovers, menus, messages, composer), panel 28 px (modals, thread panel), full for pills, switches and dots.
- Menus (agent, mode, right click) are portal popovers, placed above or below depending on available space, so they never cover the thread. From the keyboard (`components/Popover.tsx`), opening moves the focus to the chosen entry, arrows move within a list (left and right between agents and models), Tab stays inside, and Escape or a choice gives the focus back to the trigger. The focused entry shows the glow outline, inside its row.
- Composer toolbar (`components/Toolbar.tsx`): one line in every language, down to the 256 px left by the smallest window with the tools open. It is measured, not tied to widths: its labels give way one after the other until everything fits. At rest the context figures go first, then the effort, the mode and the model; the smallest widths also lose the design, context and effort buttons, before the agent's name is cut. During a turn the effort is an icon, then the model, the Queue label, the mode and the locked agent chip (the reply being written names its agent) make room for Steer, Queue and Stop.
- Icons (`apps/desktop/src/components/icons.tsx`): one set drawn for Yume on a 20 px grid, 1.6 stroke, round caps, 2 to 3 px radii, small filled "moon dots" as accents. Tuned for 14 to 18 px.
- Motion (`app.css`, `lib/presence.ts`): popovers grow from their trigger, panels rise and settle, both animate out; the segmented controls' pill slides; messages and expanded blocks slide in. Enter 180 ms ease out, exit 140 ms ease in, no bounce. `prefers-reduced-motion` turns it all off.
- No browser dialogs (`confirm`, `alert`, `prompt`): destructive actions arm on the first click and run on the second.

## Screenshots

`pnpm screenshots` expects the demo daemon and Vite to be running. For neutral screenshots, start the daemon with `YUME_HOSTNAME=yume-local` and a demo `HOME` containing `~/projects/yume`, then run `pnpm --filter @yume/daemon seed:demo`. The seed adds sub-agents in each state (one is marked failed directly in SQLite, the demo agent never fails) and writes illustrative subscription limits and three months of usage for the Usage screen, since the demo `HOME` has no CLI logins. It also creates a comparison, an interface in the chat, a designed artifact, two archived threads and six Bakus. The script serves the small sites they visit (`scripts/demo-site.mjs`, port 5173, or `YUME_DEMO_SITE_PORT` for both the daemon and the script), and the Bakus need Chrome or Edge on the machine.

`pnpm check:ui` runs against the same setup (it needs the seeded running thread). In English, French, German and Spanish it checks that the composer toolbar stays on one line from 256 px to 800 px, at rest and during a turn with Steer, Queue and Stop shown, and walks every composer picker (agent, effort, mode, project, design) and the connection card from the keyboard: the focus moves in on open, arrows move within a list, Tab stays inside, Escape and choosing give the focus back to the trigger. It also opens the Usage screen from 900 px up, on every period and view: nothing sticks out, and the arrow keys walk the chart. It exits 1 on any failure.
