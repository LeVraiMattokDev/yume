# Features

Everything Yume does, in detail. The [README](../README.md) has the short version.

- **Six agents, one thread list.** Installed CLIs are detected (on Windows too: native installers, npm, pnpm, Scoop, Volta and the full user PATH), models are listed, text and tool calls stream live, and the whole process tree stops cleanly. Each thread keeps its agent, model and session.
- **Context follows the thread.** Switch from Claude Code to Codex mid thread and Codex gets the conversation so far (budgeted, the full transcript in a file). Switch back and Claude Code resumes its own session with only what it missed. A thin divider says what was shared; it can be turned off in Settings.
- **Context at a glance.** A ring in the composer shows how full the agent's context is; click it for what fills it (conversation, tools, memory, skills). When it passes 80%, Claude Code and Codex compact it **in the background**, between two replies: keep typing, your message goes right after. **Compact now**, `/compact` and the command palette do it on demand. Gemini CLI, Cursor Agent, Antigravity and Mistral Vibe show their context when they report it, and compact on their own.
- **Rewind.** **Edit** on any of your messages takes the thread back to it: that message returns to the composer and what followed leaves the thread. In a worktree thread, **Restore files** also puts the files back as they were before that turn (Yume saves them before every turn, without touching the branch). The agent starts a fresh session with the conversation that remains.
- **AppShot.** Press **Left Shift + Right Shift** together from any app: Yume takes the whole screen, comes forward and drops the picture into the composer with a short flash. The chord can be changed in Settings > Shortcuts, or turned off; the command palette takes one too. On Linux the picture comes from the desktop's screenshot portal; global keys need an X11 session (Wayland apps cannot read the keyboard).
- **Dictation.** The microphone button in the composer turns speech into text with Whisper (whisper.cpp), on your computer: nothing is sent anywhere. The model (57 MB fast, or 181 MB accurate) is downloaded once on first use and checked against its published SHA-256. Talk, click again, and the text lands at the caret; Escape drops it.
- **Native protocols.** ACP for Gemini CLI, Cursor Agent, Antigravity and Mistral Vibe CLI, app-server for Codex, stream-json for Claude Code. Gemini CLI, Cursor Agent and Antigravity can fall back to headless JSON.
- **Execution modes.** **Ask** (approval requests appear as Allow/Deny cards in the thread, or in the corner of the window for other threads), **Auto-edit** (edits accepted, the rest gated) and **Full access**. "Allow for this thread" stops asking for one tool, until you take it back in the permissions menu.
- **Steer and queue.** While a turn runs, Enter **steers**: the turn stops and restarts with that message. `Ctrl+Enter` or **Queue** keeps it for the end of the turn. Queued items have **Send now**, and **Edit** to take them back to the composer. In short windows, select the queue count above the composer to see or edit waiting messages.
- **Git worktree per thread.** Start in the project root or in an isolated worktree on its own branch (`yume/<title>-<id>`). The Changes tool shows the branch, the changed files, those already committed but not merged, and a readable diff, refreshed after each agent edit. A commit takes every changed file, or the ones you leave checked. When a merge stops on a conflict, one click asks the agent to solve it. Archiving a thread keeps its branch; deleting it takes the worktree, the branch and the attachments off the disk. When Yume cannot make sure that a folder is the thread's, as on a disk that does not keep creation dates, the worktree and its branch stay, and Yume says where.
- **Git history.** Open the clock in Changes to browse the latest 100 commits of the thread. Search by author, subject or hash. Enter opens the first result. Copy the full hash or inspect any changed file, including images. Escape takes you back to the same search and selection. Merges show changes since the first parent.
- **Review comments.** Click a line number in a file or patch. For a range, select the code and click the speech bubble. Enter your feedback and choose **Add to message** or press `Ctrl+Enter`. The path, line range and comment join the draft. You can combine notes across files and commits. Only you send the message.
- **Worktree setup.** Right-click a project in the list of the home screen: name the files git ignores to copy into new worktrees (`.env*`), a command to install the dependencies before the agent starts, and a command to run the app, typed in the terminal by its **Run** button.
- **Compare.** Give the same task to two, three or four agents (or to one agent with different models or efforts), each in its own worktree. They work side by side: answer, stop or follow up with one of them or with all, then read what each did to a file, next to each other. **Keep this one** merges the winner into your branch. Archive the others when you like: their branches stay.
- **Interfaces in the chat.** When a slider, a table to sort or a chart says it better than text, the agent draws a small interface right in its reply, in the colors of Yume. What you choose there can go back to it as your next message.
- **Artifacts.** Ask for a page, a drawing, a document or a script: the agent makes it beside the conversation, with a live preview, its code and every version. You can go back to an older version, and an error in the page is one click away from being fixed. Artifacts run in a sandbox, away from your files and the web: they only load fonts from Google Fonts and libraries from cdnjs.
- **Designs.** The **Design** button (or `/design`) asks for a web page, an app screen, a dashboard or a poster. The agent first reads a design guide and studies finished examples, then looks at its own work on a desktop and a phone screen and corrects it. The looking needs Chrome, Edge or Chromium on the daemon's machine.
- **Tools panel.** A resizable column next to the thread: **Files** (the project tree with its changes marked, and a colored preview of code, text and images, confined to the project folder by the daemon; the files a reply links to open there, and its images show in the reply; the folder opens in your file manager or your editor), **Browser** (your dev server or any web page, with back, forward, reload and "Open in browser"; sites that refuse to be framed get a clear message instead of a blank page), **Changes** and **Artifacts**, with the terminal one click away.
- **Built-in terminal.** Use **+** for up to four terminals in a thread. Choose a number to switch shells. Hiding the panel keeps them running, with their separate scrollback. Stop an extra terminal from its own tab and confirm to end it. The phone and older clients open terminal 1. Click an address it prints: your dev server opens in **Browser**, next to the thread.
- **MCP client.** Add, enable and test stdio or HTTP servers and browse their tools. Enabled servers are passed to agents on each turn, without touching their global config.
- **MCP server.** The daemon exposes `/mcp` so a remote assistant can drive Yume: projects, agents, threads, queued or steered messages, waiting on a turn, paged reads, approvals and closing threads. A Grok Bot and OpenBot section gives the URL, the header and a config to copy, with short Tailscale, Cloudflare and VPS guides.
- **On your phone.** A native app for Android and iPhone, paired with a QR code: follow your threads, write to the agents, answer their requests, commit, use the terminal, see your usage, from your tailnet or through a tunnel, with notifications. Or the browser of the phone, over your tailnet. See [PHONE.md](PHONE.md).
- **Bakus (beta).** Small bots with a web browser of their own, which you name, dress and give a job. See [below](#bakus-beta).
- **Saved prompts.** Keep the prompts you write often in Settings, with a name. Type `/` in the composer to find one next to the commands: its text lands in your message, nothing is sent.
- **Replies first.** Text, code and tables read like a page. What the agent did between them is one quiet line ("Read 2 files, ran 1 command"): click it for each step, with its output or its diff.
- **Attachments.** Drop images and files on the conversation, or paste them. A text too long for a message goes along as a file when you paste it. A click shows an image in full. Images are sent natively where the agent supports it, otherwise paths are listed in the prompt.
- **One list of threads.** The sidebar shows the latest activity first. Use the folder button to group threads by project, or filter for working agents, requests and errors, or new replies. A thread that finished while you were elsewhere keeps a dot and a bold title until you open it. One click archives a thread (`Ctrl+Shift+A`), with an Undo; the archive sits at the bottom and slides up when you open it. Search threads by title, message, project or worktree branch (`Ctrl+K`), rename, pin and reopen. Right click (or the discreet "more" button) on a thread opens Yume's own menu; fields and selected text get Copy, Cut, Paste and Select all, and words of a conversation Quote.
- **Sub-agents.** Threads an agent starts over MCP sit under their parent in the sidebar with a live dot (working, done, failed), and the parent thread lists them in a strip: one click opens one.
- **Stash a draft.** Press `Ctrl+S` in the message box to put the current draft aside. Use the same keys in an empty box for the latest draft. The note button lets you swap with an older one. Each tab holds ten drafts per computer. Text and design survive a reload in that tab. Files stay in memory until you reload or close the tab.
- **Projects.** Picked above the composer when you start a thread. Add one by typing its path or with the system folder picker (desktop app, local daemon). Rename it, or remove it from Yume: that only forgets it in Yume's database, no file or folder on disk is touched.
- **No project needed.** Start a thread right away, like in a terminal: it runs in your home folder (or the folder set in Settings). Projects stay one click away.
- **Exact model names.** `Claude Opus 5.5`, `Claude Sonnet 5.5`, `Gemini 4 Neon`: versions come from the CLIs themselves (session init, ACP model lists), so a new release shows up with its real name.
- **Favorite models.** The star next to a model (or `F` from the keyboard) pins it under **Favorites**, at the top of the picker, whatever its agent. The picker opens there when the current model is one of them.
- **Reasoning effort.** Pick how hard the agent thinks, per thread, right next to the model: Claude Code `--effort` (Low to Max), Codex reasoning effort and the Antigravity thinking level. Only the levels the model really accepts are offered, and the picker hides when there are none (Gemini CLI, for one). A default effort lives in Settings.
- **The Moon.** A small Moon in the footer of the sidebar shows tonight's real phase, drawn in gouache. Click it for the lit share, the days since the new moon, the next seven nights and the dates of the next four principal phases. Phases are computed on your computer, with no network, and agree with the almanac to the minute.
- **Share cards.** Turn a comparison, your usage or your Bakus into a picture: pick a sky, hide the branch, the cost or the job notes, then copy it or save it as a PNG. Nothing is sent anywhere.
- **Usage.** The gauge at the bottom of the sidebar opens a full screen: what you spent per day and per agent, in cost or tokens, over a day, a week, a month, three months or all time, then the detail per model and per day. The cost is what the agent reports, or an estimate at the public API prices (Claude, OpenAI, Gemini, dated); models without a known price say so instead of guessing.
- **Limits.** What each agent really reports: Codex and Antigravity 5 hour and weekly limits (free reads), Claude Code limits seen during turns or on demand, Mistral Vibe weekly and monthly limits after each reply or on demand, and whether you are ahead of them. Gemini CLI and Cursor Agent expose no quota, so Yume shows **Unavailable** and the tokens it counted itself.
- **Coming from T3 Code.** **Import**, in Settings, brings your threads in, with their projects, commands, edits and attachments. Claude Code and Codex threads resume their own session; the others are given the conversation. T3 Code's files are only read, and importing again only adds what is new.
- **Settings.** One pane per subject: language, sky and chats folder; the agents you use and what a new thread starts with; saved prompts; shortcuts; connection, MCP servers and phone; updates.
- **Four languages.** English (default), French, German and Spanish. One typed file per language; a missing key fails the build.
- **What's new.** After every update (installer or in-app updater), a small popup lists what changed, even before the daemon answers. It counts as seen once dismissed. It can be reopened from Settings.
- **Five themes.** **Blue Sky** (default), **Sunrise**, **Sunset**, **Dusk** and **Mist**, picked under Theme in Settings. Matte gouache, no neon. The logo always keeps its original blue.
- **Made for Yume.** Its own icon set, short animations that follow the trigger (and stop with reduced motion), and confirmations shown in place, never in a browser dialog.

## Bakus (beta)

In Japanese tales, the baku eats bad dreams. In Yume, a Baku takes the dull hours of the web: comparing prices, reading the news, filling in forms, clicking through a site to find what is broken. Turn them on under **Beta features** in Settings: their faces line up at the top of the sidebar, and show who is at work and who needs you.

![The Bakus, each with its last screen and what it said](screenshots/32-bakus.webp)

- **As many as you like.** Each one has a name, a coat, a job, an agent (any of yours that takes MCP servers), a memory, a folder and one ongoing conversation.
- **Ask from anywhere.** They wait on the composer of a new thread: pick one, or start any message with `@Momo`. The answer comes back where you asked.
- **Its own browser.** A Baku runs Chrome, Edge, Chromium or Brave with a profile that only it uses: it never sees your tabs, your accounts or another Baku's. The sites you sign it in to stay signed in.
- **Live, and in your hands.** Watch its screen while it works. **Take control** gives you the mouse and the keyboard, on any page; it waits until you give them back. For a sign-in, a code or a payment it calls you.
- **It asks first.** A careful Baku asks before it sends, publishes, deletes, accepts or buys anything. A free one only asks before it buys. The question comes as a card, in its room or in the corner of the window. "Always here" stops asking for one kind of action on one site, until you take it back in its settings. Yume reads the page to tell what a button does, and a page can be misleading: keep the accounts that matter most out of its reach.
- **Routines.** At a set time, at an interval, once, or when a page changes (which costs no token until it does), even with the window closed, as long as Yume's service runs. Set them yourself or ask in the chat: "every morning at 8, give me the five stories that matter".

| | |
| --- | --- |
| ![A Baku at work, its browser live](screenshots/33-baku-room.webp) | ![A Baku asks before it sends](screenshots/34-baku-asks.webp) |

## Keyboard shortcuts

`Ctrl+N` new thread, `Ctrl+K` search, `Ctrl+F` find in the thread, ``Ctrl+` `` terminal, `Ctrl+Shift+E` files, `Ctrl+Shift+B` browser, `Ctrl+Shift+G` Git changes, `F7` and `Shift+F7` next and previous change, `Ctrl+Shift+P` artifacts, `Ctrl+Shift+A` archive the thread, `Ctrl+Shift+D` the Bakus, `Ctrl+,` settings, `Esc` closes the open panel.

## Screenshots

| | |
| --- | --- |
| ![New thread: pick a project and a worktree](screenshots/01-home.webp) | ![Built-in terminal](screenshots/03-terminal.webp) |
| ![MCP servers](screenshots/04-mcp.webp) | ![Agent picker](screenshots/05-agent-picker.webp) |
| ![Approval card](screenshots/06-approval.webp) | ![Live streaming](screenshots/07-streaming.webp) |
| ![Dusk sky](screenshots/08-dusk.webp) | ![Daemon unreachable screen](screenshots/09-connect.webp) |
| ![Sunrise sky, the logo stays blue](screenshots/11-sunrise.webp) | ![Settings](screenshots/17-settings.webp) |
| ![Sunset sky](screenshots/13-sunset.webp) | ![Mist sky](screenshots/14-mist.webp) |
| ![Queued messages during a turn](screenshots/15-queue.webp) | ![Remote MCP connection recipes](screenshots/16-mcp-remote.webp) |
| ![Settings in French](screenshots/18-language.webp) | ![New thread without a project](screenshots/19-no-project.webp) |
| ![Exact model names with versions](screenshots/20-models.webp) | ![Subscription limits](screenshots/21-usage.webp) |
| ![What's new after an update](screenshots/22-whats-new.webp) | ![Daemon status, shown in place](screenshots/23-daemon-status.webp) |
| ![Manage agents opens Settings on Agents](screenshots/24-manage-agents.webp) | ![Delete asks in place](screenshots/25-confirm-in-place.webp) |
| ![Reasoning effort, only the levels the model accepts](screenshots/26-effort.webp) | ![Usage: the cost per day and per agent](screenshots/27-usage-models.webp) |
| ![Tools panel: project files and a colored preview](screenshots/28-files.webp) | ![Tools panel: built-in browser on a local dev server](screenshots/29-browser.webp) |
| ![A site that refuses frames, said plainly](screenshots/30-browser-blocked.webp) | ![A conversation in the new type](screenshots/31-typography.webp) |
| ![Compare: the same task for three agents](screenshots/35-compare-setup.webp) | ![Their answers side by side, with time, tokens and cost](screenshots/36-compare.webp) |
| ![What each of them did to the same file](screenshots/37-compare-files.webp) | ![An interface drawn by the agent in its reply](screenshots/38-chat-ui.webp) |
| ![Asking for a design](screenshots/39-design.webp) | ![Perseids poster with simulated meteor rates in the artifact panel](screenshots/40-artifact.webp) |
| ![The archive open in the sidebar, and a message for a Baku](screenshots/41-archive.webp) | ![The Moon in the sidebar with the next seven nights and upcoming phases](screenshots/42-moon.webp) |
| ![A comparison as a picture to share](screenshots/53-share-compare.webp) | ![The usage as a picture to share](screenshots/54-share-usage.webp) |
| ![The Bakus as a picture to share](screenshots/55-share-bakus.webp) | |
