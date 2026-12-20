# Plan: share the conversation when a thread changes agent

Status: implemented on `feat/context-handoff`. Scope: `packages/daemon`, `packages/protocol`, `apps/desktop`.

## Problem

A thread keeps one CLI session (`thread.providerSessionId`). Each turn resumes it, so the CLI reloads the history itself.

- **Same agent, other model** (Opus to Sonnet): the session is kept and the CLI resumes it with `--model <new>`. The new model sees everything. Nothing to fix.
- **Other agent** (Claude Code to Codex): `threads.update` used to set `providerSessionId: null`. The next turn opened a fresh session and sent only the new message. The new agent started blind while the thread on screen suggested the conversation went on.
- **Resume failure**: Codex app-server and ACP fall back to a new session when resume fails. Same blindness, silently.

Goal: whenever an agent opens a session that has not seen part of the thread, it receives what it missed first.

## Rule

> An agent that missed messages of this thread gets them in front of its prompt.

- **New session** (no session to resume, or resume failed): it missed everything.
- **Resumed session**: it missed only what came after the last message it saw, that is the turns of other agents.

The adapter knows whether its session is new, so it asks for the context once, through `withContext(ctx, fresh, argv)` in `providers/types.ts`.

## Design

### 1. One session per agent (`thread.sessions`)

- New column `threads.sessions`: `{ [providerId]: { sessionId, seenMessageId } }`. `providerSessionId` stays the active agent's session.
- Switching agent (`threads.update`, MCP `update_thread`) resumes that agent's own session through `sessionFor(thread, providerId)`, or starts a new one.
- A `session` event records the session. At the end of the turn, `seenMessageId` moves to the thread's last message. It is a message id, not a time, so two messages written in the same millisecond are never missed (`listMessages` breaks ties with `rowid`).
- Migration v6: the current session is kept under the current provider, seen up to the thread's last message.
- Legacy session with no entry: taken as up to date. Seen message deleted: everything is sent.

### 2. Handoff builder (`packages/daemon/src/handoff.ts`)

- Per message, under its author (`User`, or `Claude Code (Claude Opus 5.5)` from the `turn.started` events): text as written, one line per tool call (`- Edit · src/app.ts`, `(failed)`), attachments with their path, approvals (`Allowed:` / `Denied:`). Reasoning, tool output and diffs stay out.
- Header: new session or "since your last turn", "context only, not a new request", working folder and branch, and a reminder that edits are already on disk (`git status`, `git diff`).
- Wrapped in `<previous_conversation> ... </previous_conversation>`, then `New message:` and the prompt.
- A slash command is sent alone (a prefix would stop the CLI from reading it as a command). Its turn does not count as seen, so the context goes with the next message.

### 3. Budget

- 60 000 chars inline (about 15k tokens). Over budget: the first user message (usually the goal), then the newest messages while they fit, with `[N earlier messages left out]` in between.
- A message longer than a third of the room keeps its head and tail, `[... N chars left out ...]` in the middle.
- The full transcript is always written to `<dataDir>/attachments/<threadId>/context-<turnId>.md`, and the prompt names it.
- Prompt passed as a command line argument (PTY mode on Windows, Cursor headless): a short form, about 6 000 chars of the latest messages and the file to read first.

### 4. Visibility

- The user's message stays what they typed.
- The adapter emits a `context` event. It becomes the first part of the agent's reply (`MessagePart` kind `context`) and a `context.shared` entry in the event log.
- The thread shows a thin divider: **Context from Claude Code**, with `14 messages, about 9k tokens, 3 left out` on hover. Sharing off: **Started without context**.

### 5. Setting

`Settings > Agents > Share context on switch`, on by default. Off sends nothing to the other vendor and still shows the divider.

### 6. Same agent, other model

No change: the session is kept and resumed, no context is sent. A test pins it.

## Tests (`packages/daemon/test/handoff.test.ts`)

- Builder: nothing to share, rendering and authors, what stays out, "since your last turn", budget keeps the goal and the latest turns, long message cut, short argument form.
- `withContext`: prefix and notice, slash command alone.
- Turns with two recording agents: switch gives the conversation and writes the file; coming back resumes the old session and sends only the other agent's turns; model change sends nothing; resume failure sends everything; sharing off sends nothing and leaves the notice.
- Migration v6 on a v5 database.

## Later

- **Native injection for Codex**: the app-server can take history as conversation items instead of prompt text.
- **Summary handoff**: for long threads, ask the outgoing agent for a short summary (goal, decisions, open points) instead of the raw transcript.
- **Fork a thread to another agent**: same builder, new thread, original untouched. A second opinion in one click.
