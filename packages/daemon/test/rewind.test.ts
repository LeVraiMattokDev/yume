import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { withContext, type ProviderAdapter } from "../src/providers/types.ts";
import { SettingsService } from "../src/settings.ts";
import { Store } from "../src/store.ts";
import { TerminalManager } from "../src/terminal.ts";
import { ThreadService } from "../src/threads.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** An agent whose turns edit files: "write <file> <text>" or "delete <file>". */
function editor() {
  const prompts: string[] = [];
  const adapter: ProviderAdapter = {
    descriptor: { id: "ed", label: "Editor", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false } },
    detect: async () => ({ state: "ready" }),
    async runTurn(ctx) {
      ctx.emit({ type: "session", sessionId: ctx.sessionId ?? `ed-${ctx.turnId}` });
      prompts.push(withContext(ctx, !ctx.sessionId, false));
      for (const cmd of ctx.prompt.split(";")) {
        const [op, file, ...rest] = cmd.trim().split(" ");
        if (op === "write") writeFileSync(join(ctx.cwd, file!), rest.join(" "));
        if (op === "delete") unlinkSync(join(ctx.cwd, file!));
      }
      ctx.emit({ type: "text", text: `done: ${ctx.prompt}` });
    },
  };
  return { adapter, prompts };
}

describe("rewind", () => {
  let dir: string;
  let repo: string;
  let sqlite: ReturnType<typeof openDb>["sqlite"];
  let store: Store;
  let turns: TurnRunner;
  let threads: ThreadService;
  let ed: ReturnType<typeof editor>;
  let threadId: string;
  const events: string[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-rewind-"));
    repo = join(dir, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    run(repo, "config", "core.autocrlf", "false");
    writeFileSync(join(repo, "README.md"), "original\n");
    writeFileSync(join(repo, ".gitignore"), "*.log\n");
    run(repo, "add", ".");
    run(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");

    const opened = openDb(join(dir, "db.sqlite"));
    sqlite = opened.sqlite;
    store = new Store(opened.db);
    const registry = new ProviderRegistry();
    ed = editor();
    registry.register(ed.adapter);
    const bus = new EventBus();
    bus.on("event", (e) => events.push(e.type));
    turns = new TurnRunner(store, registry, bus, { dataDir: dir });
    threads = new ThreadService({ store, providers: registry, turns, terminals: new TerminalManager(bus), bus, settings: new SettingsService(store), dataDir: dir });
    const project = store.createProject({ name: "p", path: repo });
    threadId = store.createThread({
      projectId: project.id,
      providerId: "ed",
      model: null,
      mode: "full-access",
      effort: null,
      cwd: repo,
      // The repository itself stands in for the thread's worktree.
      worktree: { path: repo, branch: "main", baseRef: "main" },
      parentThreadId: null,
    }).id;
  });
  afterEach(() => {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const send = async (text: string) => {
    turns.send(threadId, text);
    await turns.waitForIdle(threadId);
  };
  const userMessage = (text: string) => store.listMessages(threadId).find((m) => m.role === "user" && m.parts.some((p) => p.kind === "text" && p.text === text))!;
  const read = (file: string) => (existsSync(join(repo, file)) ? readFileSync(join(repo, file), "utf8") : null);

  it("never follows a link out of the worktree to remove a file", async () => {
    await send("write a.txt one");
    const outside = join(dir, "outside");
    for (const folder of [outside, join(repo, "d")]) mkdirSync(folder);
    for (const folder of [outside, join(repo, "d")]) writeFileSync(join(folder, "victim.txt"), "keep");
    run(repo, "add", "d/victim.txt");
    rmSync(join(repo, "d"), { recursive: true });
    symlinkSync(outside, join(repo, "d"), "junction");

    await threads.rewind(threadId, userMessage("write a.txt one").id, true);
    expect(read("a.txt")).toBeNull();
    expect(existsSync(join(outside, "victim.txt"))).toBe(true);
    expect(existsSync(join(repo, "d"))).toBe(false);
  });

  it("keeps a link that was there before the turn, and what is behind it", async () => {
    const outside = join(dir, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "data.txt"), "keep");
    symlinkSync(outside, join(repo, "linked"), "junction");
    await send("write a.txt one");
    writeFileSync(join(outside, "later.txt"), "keep");

    await threads.rewind(threadId, userMessage("write a.txt one").id, true);
    expect(read("a.txt")).toBeNull();
    expect(read("linked/data.txt")).toBe("keep");
    expect(read("linked/later.txt")).toBe("keep");
  });

  it("puts the files back as they were before the turn, and forgets the later turns", async () => {
    writeFileSync(join(repo, "notes.txt"), "mine");
    writeFileSync(join(repo, "debug.log"), "ignored");
    await send("write a.txt one; write README.md changed");
    await send("write b.txt two; delete README.md; write debug.log agent");
    const head = run(repo, "rev-parse", "HEAD");
    expect(threads.checkpoints(threadId)).toHaveLength(2);

    const second = await threads.rewind(threadId, userMessage("write b.txt two; delete README.md; write debug.log agent").id, true);
    expect(second).toEqual({ text: "write b.txt two; delete README.md; write debug.log agent", attachments: [], restored: true });
    expect(read("b.txt")).toBeNull();
    expect(read("a.txt")).toBe("one");
    expect(read("README.md")).toBe("changed");
    expect(read("notes.txt")).toBe("mine");
    // Ignored files are not part of a checkpoint: left as they are.
    expect(read("debug.log")).toBe("agent");
    expect(store.listMessages(threadId)).toHaveLength(2);
    expect(threads.checkpoints(threadId)).toHaveLength(1);
    expect(events).toContain("messages.removed");

    await threads.rewind(threadId, userMessage("write a.txt one; write README.md changed").id, true);
    expect(read("a.txt")).toBeNull();
    expect(read("README.md")).toBe("original\n");
    expect(read("notes.txt")).toBe("mine");
    expect(run(repo, "rev-parse", "HEAD")).toBe(head);
    expect(run(repo, "status", "--porcelain")).toBe("?? notes.txt");
    expect(store.listMessages(threadId)).toHaveLength(0);
    expect(run(repo, "for-each-ref", "refs/yume/")).toBe("");
  });

  it("keeps the files when asked, and the next turn starts a new session with what is left", async () => {
    await send("write a.txt one");
    await send("write a.txt two");
    const before = store.getThread(threadId)!;
    expect(before.providerSessionId).toBeTruthy();

    const r = await threads.rewind(threadId, userMessage("write a.txt two").id, false);
    expect(r.restored).toBe(false);
    expect(read("a.txt")).toBe("two");
    expect(store.getThread(threadId)).toMatchObject({ providerSessionId: null, sessions: null });

    await send("write c.txt three");
    const prompt = ed.prompts.at(-1)!;
    expect(prompt).toContain("### User\nwrite a.txt one");
    expect(prompt).not.toContain("write a.txt two");
    expect(prompt.endsWith("New message:\nwrite c.txt three")).toBe(true);
  });

  it("gives the files of the message back, and only its own text", async () => {
    turns.send(threadId, "write a.txt one", [{ name: "été.png", mime: "image/png", dataBase64: "aW1n" }, { name: "gone.txt", mime: "text/plain", dataBase64: "eA==" }]);
    await turns.waitForIdle(threadId);
    const sent = userMessage("write a.txt one");
    const gone = sent.parts.find((p) => p.kind === "attachment" && p.name === "gone.txt");
    if (gone?.kind === "attachment") rmSync(gone.path);
    expect(await threads.rewind(threadId, sent.id, false)).toEqual({
      text: "write a.txt one",
      attachments: [{ name: "été.png", mime: "image/png", size: 3, dataBase64: "aW1n" }],
      restored: false,
    });
  });

  it("still gives the agent its own replies when sharing is off", async () => {
    const settings = new SettingsService(store);
    settings.update({ shareContext: false });
    // A runner that reads the setting, as the daemon's does.
    const registry = new ProviderRegistry();
    registry.register(ed.adapter);
    turns = new TurnRunner(store, registry, new EventBus(), { dataDir: dir, shareContext: () => settings.get().shareContext });
    threads = new ThreadService({ store, providers: registry, turns, terminals: new TerminalManager(new EventBus()), bus: new EventBus(), settings, dataDir: dir });
    await send("write a.txt one");
    await send("write a.txt two");
    await threads.rewind(threadId, userMessage("write a.txt two").id, false);
    await send("write a.txt three");
    expect(ed.prompts.at(-1)).toContain("done: write a.txt one");
  });

  it("refuses what it cannot do", async () => {
    await send("write a.txt one");
    const reply = store.listMessages(threadId).find((m) => m.role === "assistant")!;
    await expect(threads.rewind(threadId, reply.id, false)).rejects.toThrow(/your messages/);
    store.updateThread(threadId, { worktree: null });
    await expect(threads.rewind(threadId, userMessage("write a.txt one").id, true)).rejects.toThrow(/worktree/);
  });
});
