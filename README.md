# Yume

<img src="assets/brand/yume-logo-painted-moon.png" width="96" alt="Yume logo: a painted white moon on a cobalt sky" />

Yume (夢, "dream") drives your coding agents from one interface: **Claude Code**, **Codex**, **Gemini CLI**, **Cursor Agent**, **Antigravity** and **Mistral Vibe CLI**. It runs on your computer or on a remote server, with the accounts you already have.

![A thread in its own worktree, with the Git changes](docs/screenshots/02-thread-git.webp)

## Highlights

- **Thread titles and suggested replies.** A small model from your agent names new threads and suggests a follow-up. Press Tab or tap to edit it before sending. Turn suggestions off in Settings. Extra requests can count toward your provider quota.
- **One list of threads** for every agent. Group it by project or filter for active work, requests, errors and new replies. Start a thread right from a project heading. Hold Ctrl (Cmd on Mac) to see the shortcuts for the first nine rows. Switch agent mid thread and the conversation follows.
- **You stay in control.** Approve actions, steer or queue messages, rewind to any message. If another turn arrives while a rewind is being prepared, Yume preserves the conversation. Pick what Enter does during a reply in Settings > Shortcuts. On a short screen the queue opens from its count above the message box.
- **Keep a draft for later.** Press Ctrl+S (Cmd+S on Mac) while writing to put a draft aside. Press it again in an empty box to bring the latest one back, or use the note button to swap drafts.
- **Reconnect without guessing.** Drafts, pins and unread replies stay with their computer. When the Yume service supports receipts, the desktop and phone save a tracking ID before sending a draft. If the reply is lost, they check that ID before a retry. The desktop checks each agent separately for comparison follow-ups.
- **Safe parallel work.** Give a thread its own Git worktree, or compare up to four agents on the same task. Changes remembers your commit message and the files you unchecked while you switch tools. If a branch moves before you confirm a merge, Yume asks you to review it again.
- **Go to a file.** Use Ctrl+P (Cmd+P on Mac) in a thread. Type part of a name or a path, optionally followed by a line number such as `Composer.tsx:120`. To mention a file in a message, type `@` and pick it from the list.
- **Find in code.** Click in a file or patch and press Ctrl+F (Cmd+F on Mac) to search the visible preview. Enter and Shift+Enter move between matches. Esc returns focus without closing the review.
- **Git history.** Open History in Changes to search the latest 100 commits by author, subject or hash. Inspect files, patches and images without changing your checkout.
- **File previews.** The owner can also preview images, video, audio, PDFs and text outside the project when an assistant reply, user attachment, tool image or file operation in that thread names the exact file. Sensitive files stay blocked. Click a local file link in a message or select a file in Files to view images, play video and audio, read PDFs or inspect code. Raster previews recognize images with the wrong extension. When Linux playback plugins are missing, use Open with system app for local video and audio. For archives, use Show in folder or Open with system app on the local computer. Web links, including direct media URLs, open in your browser only when clicked.
- **Review with an agent.** Click a line number in Files or Changes, or select code and click Add comment. You can also tab to the line numbers, extend a selection with `Shift` and the arrow keys, then press `Enter`. Yume appends the location and your comment to the current message. You can add more notes and edit them before sending.
- **Terminal tabs.** Keep up to four shells per thread. Hide the panel and return to the same shell and its output. Click a location such as `src/app.ts:42` to open that line in Files. Select output and choose **Quote** from the context menu to add it to your draft. On a paired phone, select any active terminal to pick up where you left off.
- **Overview of a thread.** Press Ctrl+Alt+B to see its branch, pull request, checks, changed files and commits beside the conversation. Open a patch in place, or ask the agent to fix the checks that fail.
- **Desktop workspace.** Choose the project and workspace below the message box. Usage and Settings sit below the threads. Click the branch under a thread title or press Ctrl+Shift+G to open Changes, then choose Expand review to see files and code side by side on wide screens. Press Escape to return to the conversation. Compare has the same Expand review and Restore layout controls. Press Ctrl+B to fold the sidebar into a strip of shortcuts. Ctrl+K switches threads at any width. Quote a phrase like `"terminal panel"` to keep the words together or start with `>` to list actions only.
- **Optional moon phase.** The calendar is off by default. Enable Moon phase widget in Settings > Appearance on each device. The painted Yume logo stays.
- **More than text.** Agents can make pages, designs, documents and small interfaces, with a live preview.
- **On your phone.** Follow threads and answer requests from Android, iPhone or a browser. In the native app, pin a thread, filter for new replies, open existing comparisons, type `/` for saved prompts and tap a thread title to see token usage and estimated API cost. [Set it up](docs/PHONE.md).
- **Bakus (beta).** Small bots with their own web browser, for the dull hours of the web. [Meet them](docs/FEATURES.md#bakus-beta).
- **Open to assistants.** Another assistant can drive Yume over MCP. [Connect one](docs/MCP.md).

The [full feature list](docs/FEATURES.md) also covers dictation, usage and limits, the Moon phase widget, themes, chat backgrounds, languages and shortcuts.

| | |
| --- | --- |
| ![Three agents compared side by side](docs/screenshots/36-compare.webp) | ![Perseids poster with simulated meteor rates in the artifact panel](docs/screenshots/40-artifact.webp) |

## Install

**Windows:** download `Yume_x.y.z_x64-setup.exe` from the [latest release](https://github.com/LeVraiMattokDev/yume/releases/latest) and run it. You only need to install and sign in to at least one agent. The installer is not code signed yet, so SmartScreen asks for confirmation (More info, Run anyway).

For **Linux x86_64**, download the `.AppImage` from the [latest release](https://github.com/LeVraiMattokDev/yume/releases/latest) when available or the [Nightly release](https://github.com/LeVraiMattokDev/yume/releases/tag/nightly), save it in a writable folder, mark it executable and launch it. It targets Ubuntu 24.04 or an equivalent distribution (glibc 2.39 or later). On glibc 2.39, the integrated terminal falls back to a basic terminal, because its native module needs glibc 2.42. Keep launching the AppImage to receive updates.

**Linux and macOS:** [build from source](docs/SETUP.md#build-from-source).

Yume tells you when an update is ready. To get every change to `main` early, choose **Nightly** in **Settings > About > Update channel**. It may contain bugs, and shares its data with Stable: back up important work first.

## Run from source

You need Node 24+ and pnpm 10+. The desktop app also needs Rust, CMake and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
pnpm install
pnpm tauri dev         # the desktop app, starts the daemon too
```

Without Rust, run `pnpm dev:daemon` and `pnpm dev:ui`, then open http://localhost:1420.

## Documentation

| | |
| --- | --- |
| [Features](docs/FEATURES.md) | Everything Yume does, with screenshots |
| [Setup](docs/SETUP.md) | Source builds, remote server, Mistral Vibe, environment variables, commands |
| [Local vault](docs/SECRETS.md) | OpenAI key vault on Windows and Linux |
| [Phone](docs/PHONE.md) | Mobile app, pairing, notifications |
| [MCP](docs/MCP.md) | Let another assistant drive Yume |
| [Architecture](docs/ARCHITECTURE.md) | How the pieces fit together |
| [Releasing](docs/RELEASING.md) | Stable and Nightly builds |

Want to help? Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## License

[MIT](LICENSE)
