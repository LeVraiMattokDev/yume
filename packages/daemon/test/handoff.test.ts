import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Message, MessagePart } from "@yume/protocol";
import { MIGRATIONS, openDb } from "../src/db/index.ts";
import { buildHandoff, sessionFor } from "../src/handoff.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { withContext, type ProviderAdapter, type TurnContext } from "../src/providers/types.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

let n = 0;
function msg(role: Message["role"], parts: MessagePart[], turnId = `turn_${n}`): Message {
  n++;
  return { id: `msg_${n}`, threadId: "thr", turnId, role, parts, state: "complete", createdAt: n, updatedAt: n };
}
const text = (t: string): MessagePart => ({ kind: "text", text: t });

describe("buildHandoff", () => {
  const base = { authorOf: () => "Claude Code (Opus)", agentOf: () => "Claude Code", fresh: true, cwd: "/repo", branch: null, file: "/data/context.md" };

  it("returns null when nothing was said", () => {
    expect(buildHandoff({ ...base, messages: [] })).toBeNull();
    expect(buildHandoff({ ...base, messages: [msg("assistant", [{ kind: "reasoning", text: "hm" }])] })).toBeNull();
  });

  it("renders authors, tools, attachments and approvals, without thinking or tool output", () => {
    const h = buildHandoff({
      ...base,
      branch: "yume/fix",
      messages: [
        msg("user", [text("Fix the login bug"), { kind: "attachment", name: "shot.png", mime: "image/png", size: 1, path: "/a/shot.png" }]),
        msg("assistant", [
          { kind: "reasoning", text: "secret thinking" },
          { kind: "tool", toolId: "1", name: "Edit", title: "Edit · src/login.ts", status: "done", output: "big output" },
          { kind: "tool", toolId: "2", name: "Bash", title: "Run · pnpm test", status: "error" },
          { kind: "tool", toolId: "3", name: "setup", title: "Run · TOKEN=secret pnpm install", status: "error" },
          { kind: "approval", requestId: "r", toolName: "Bash", title: "Run · rm -rf dist", status: "denied" },
          text("Fixed it."),
        ]),
      ],
    })!;
    expect(h.text).toContain("<previous_conversation>");
    expect(h.text).toContain("### User\nFix the login bug\n- Attached: shot.png (/a/shot.png)");
    expect(h.text).toContain("### Claude Code (Opus)\n- Edit · src/login.ts\n- Run · pnpm test (failed)\n- Worktree setup (failed)\n- Denied: Run · rm -rf dist\nFixed it.");
    expect(h.text).toContain("/repo (branch yume/fix)");
    expect(h.text).toContain("not a new request");
    expect(h.text).toContain("/data/context.md");
    expect(h.text.endsWith("New message:\n")).toBe(true);
    expect(h.text).not.toContain("secret thinking");
    expect(h.text).not.toContain("big output");
    expect(h).toMatchObject({ messages: 2, omitted: 0, agents: ["Claude Code"] });
  });

  it("says so when the agent only missed part of the thread", () => {
    const h = buildHandoff({ ...base, fresh: false, messages: [msg("user", [text("hi")])] })!;
    expect(h.text).toContain("since your last turn");
  });

  it("keeps the first request and the latest turns within the budget", () => {
    const messages = [msg("user", [text("GOAL: ship the feature")])];
    for (let i = 0; i < 40; i++) messages.push(msg(i % 2 ? "user" : "assistant", [text(`step ${i} ${"x".repeat(500)}`)]));
    const h = buildHandoff({ ...base, messages, budget: 6_000 })!;
    expect(h.text.length).toBeLessThan(6_500);
    expect(h.text).toContain("GOAL: ship the feature");
    expect(h.text).toContain("step 39");
    expect(h.text).not.toContain("step 0 ");
    expect(h.omitted).toBeGreaterThan(0);
    expect(h.text).toMatch(/\[\d+ earlier messages left out\]/);
    // The file keeps everything.
    expect(h.full).toContain("step 0 ");
  });

  it("cuts one very long message in the middle", () => {
    const h = buildHandoff({ ...base, messages: [msg("user", [text(`HEAD${"y".repeat(50_000)}TAIL`)])], budget: 6_000 })!;
    expect(h.text).toContain("HEAD");
    expect(h.text).toContain("TAIL");
    expect(h.text).toMatch(/chars left out/);
  });

  it("has a short form for prompts passed as arguments", () => {
    const messages = Array.from({ length: 30 }, (_, i) => msg("user", [text(`m${i} ${"z".repeat(1_000)}`)]));
    const h = buildHandoff({ ...base, messages })!;
    expect(h.tail.length).toBeLessThan(8_000);
    expect(h.tail).toContain("Read the full transcript first: /data/context.md");
    expect(h.tail).toContain("m29");
  });
});

describe("withContext", () => {
  const ctx = (prompt: string, emitted: unknown[]) =>
    ({
      prompt,
      emit: (e: unknown) => emitted.push(e),
      context: () => ({ text: "PREFIX\n", tail: "TAIL\n", part: { kind: "context", shared: true, agents: [], messages: 1, omitted: 0, tokens: 1 } }),
    }) as unknown as TurnContext;

  it("puts the context first and leaves a notice", () => {
    const emitted: unknown[] = [];
    expect(withContext(ctx("hello", emitted), true, false)).toBe("PREFIX\nhello");
    expect(emitted).toHaveLength(1);
    expect(withContext(ctx("hello", []), true, true)).toBe("TAIL\nhello");
  });

  it("sends a slash command alone", () => {
    const emitted: unknown[] = [];
    expect(withContext(ctx("/compact", emitted), true, false)).toBe("/compact");
    expect(emitted).toHaveLength(0);
    // Not a command for a Baku, whose agent must still learn who it is.
    expect(withContext({ ...ctx("/r/lanterns?", []), confined: true, brief: () => "BRIEF\n" }, true, false)).toBe("PREFIX\nBRIEF\n/r/lanterns?");
  });
});

/* Turns: two recording agents on one thread */

interface Seen {
  prompt: string;
  sessionId: string | null;
}

function recorder(id: string, label: string, opts: { failResume?: boolean } = {}) {
  const seen: Seen[] = [];
  const adapter: ProviderAdapter = {
    descriptor: { id, label, command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false } },
    detect: async () => ({ state: "ready" }),
    async runTurn(ctx) {
      // Like the app-server and ACP adapters: a resume that fails opens a new session.
      const resumed = ctx.sessionId && !opts.failResume ? ctx.sessionId : null;
      const sessionId = resumed ?? `${id}-${ctx.turnId}`;
      ctx.emit({ type: "session", sessionId });
      const prompt = withContext(ctx, !resumed, false);
      seen.push({ prompt, sessionId: ctx.sessionId });
      ctx.emit({ type: "text", text: `${label} did: ${ctx.prompt}` });
    },
  };
  return { adapter, seen };
}

describe("context handoff between agents", () => {
  let dir: string;
  let sqlite: ReturnType<typeof openDb>["sqlite"];
  let store: Store;
  let turns: TurnRunner;
  let share = true;
  let alpha: ReturnType<typeof recorder>;
  let beta: ReturnType<typeof recorder>;
  let threadId: string;

  const setup = (betaOpts: { failResume?: boolean } = {}) => {
    dir = mkdtempSync(join(tmpdir(), "yume-handoff-"));
    const opened = openDb(join(dir, "db.sqlite"));
    sqlite = opened.sqlite;
    store = new Store(opened.db);
    const registry = new ProviderRegistry();
    alpha = recorder("alpha", "Alpha");
    beta = recorder("beta", "Beta", betaOpts);
    registry.register(alpha.adapter);
    registry.register(beta.adapter);
    turns = new TurnRunner(store, registry, new EventBus(), { dataDir: dir, shareContext: () => share });
    const project = store.createProject({ name: "p", path: dir });
    threadId = store.createThread({
      projectId: project.id,
      providerId: "alpha",
      model: "alpha-large",
      mode: "full-access",
      effort: null,
      cwd: dir,
      worktree: null,
      parentThreadId: null,
    }).id;
  };
  const send = async (text: string) => {
    turns.send(threadId, text);
    await turns.waitForIdle(threadId);
  };
  /** What `threads.update` does on an agent switch. */
  const switchTo = (providerId: string) => {
    const t = store.getThread(threadId)!;
    store.updateThread(threadId, { providerId, providerSessionId: sessionFor(t, providerId) });
  };
  const notices = () =>
    store
      .listMessages(threadId)
      .flatMap((m) => m.parts)
      .filter((p) => p.kind === "context");

  beforeEach(() => {
    share = true;
  });
  afterEach(() => {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("gives the new agent the conversation, and the old one only what it missed when it comes back", async () => {
    setup();
    await send("first task");
    expect(alpha.seen[0]!.prompt).toBe("first task");

    switchTo("beta");
    await send("second task");
    const handed = beta.seen[0]!.prompt;
    expect(handed).toContain("<previous_conversation>");
    expect(handed).toContain("### User\nfirst task");
    expect(handed).toContain("### Alpha (Alpha Large)\nAlpha did: first task");
    expect(handed.endsWith("New message:\nsecond task")).toBe(true);
    expect(notices()).toEqual([expect.objectContaining({ shared: true, agents: ["Alpha"], messages: 2 })]);
    const file = handed.match(/Full transcript, nothing left out: (.+)/)![1]!;
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("first task");

    // Beta again: it has its session and saw everything.
    await send("third task");
    expect(beta.seen[1]!.prompt).toBe("third task");
    expect(beta.seen[1]!.sessionId).toMatch(/^beta-/);

    // Back to Alpha: its own session is resumed, and it only gets Beta's turns.
    switchTo("alpha");
    await send("fourth task");
    const back = alpha.seen[1]!;
    expect(back.sessionId).toMatch(/^alpha-/);
    expect(back.prompt).toContain("since your last turn");
    expect(back.prompt).toContain("second task");
    expect(back.prompt).toContain("third task");
    expect(back.prompt).not.toContain("first task");
  });

  it("changing the model keeps the session and sends nothing more", async () => {
    setup();
    await send("one");
    store.updateThread(threadId, { model: "alpha-small" });
    await send("two");
    expect(alpha.seen[1]!.prompt).toBe("two");
    expect(alpha.seen[1]!.sessionId).toMatch(/^alpha-/);
    expect(notices()).toHaveLength(0);
  });

  it("gives everything when a resume fails", async () => {
    setup({ failResume: true });
    switchTo("beta");
    await send("one");
    await send("two");
    // Second turn: resume failed, the new session gets turn one.
    expect(beta.seen[1]!.prompt).toContain("### User\none");
  });

  it("leaves a notice and sends nothing when sharing is off", async () => {
    setup();
    await send("private");
    share = false;
    switchTo("beta");
    await send("next");
    expect(beta.seen[0]!.prompt).toBe("next");
    expect(notices()).toEqual([expect.objectContaining({ shared: false, agents: ["Alpha"] })]);
  });
});

describe("migration to one session per agent", () => {
  it("keeps the current session, seen up to the last message", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yume-migrate-"));
    const path = join(dir, "db.sqlite");
    // As of v5: a thread with a session and two messages, no `sessions` column yet.
    const old = new Database(path);
    for (const sql of MIGRATIONS.slice(0, 5)) old.exec(sql);
    old.exec(`
      INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p', 'p', '/p', 1, 1);
      INSERT INTO threads (id, project_id, title, provider_id, provider_session_id, created_at, updated_at) VALUES ('t', 'p', 'T', 'codex', 'sid-1', 1, 1);
      INSERT INTO threads (id, project_id, title, provider_id, created_at, updated_at) VALUES ('u', 'p', 'U', 'codex', 1, 1);
      INSERT INTO messages (id, thread_id, role, parts, state, created_at, updated_at) VALUES ('m1', 't', 'user', '[]', 'complete', 5, 5);
      INSERT INTO messages (id, thread_id, role, parts, state, created_at, updated_at) VALUES ('m2', 't', 'assistant', '[]', 'complete', 6, 6);
      PRAGMA user_version = 5;
    `);
    old.close();
    const migrated = openDb(path);
    const store = new Store(migrated.db);
    expect(store.getThread("t")!.sessions).toEqual({ codex: { sessionId: "sid-1", seenMessageId: "m2" } });
    expect(store.getThread("u")!.sessions).toBeNull();
    migrated.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
