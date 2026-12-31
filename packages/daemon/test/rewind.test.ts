import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as checkpoints from "../src/checkpoints.ts";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { withContext, type ProviderAdapter } from "../src/providers/types.ts";
import { SettingsService } from "../src/settings.ts";
import { Store } from "../src/store.ts";
import { TerminalManager } from "../src/terminal.ts";
import { ThreadService } from "../src/threads.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";
import { startDaemon } from "./fixtures/daemon.ts";

const { checkpointRef, hasCheckpoint } = checkpoints;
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

it("does not erase a turn from another client while a rewind preview is in transit", async () => {
  const daemon = await startDaemon();
  const first = await daemon.connect();
  const other = await daemon.connect();
  try {
    vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const { id: threadId } = await first.call("threads.create", { providerId: "mock", mode: "full-access" });
    await first.call("threads.send", { threadId, text: "First turn" });
    await daemon.turns.waitForIdle(threadId);
    const seen = await first.call("threads.messages", { threadId });
    const messageId = seen[0]!.id;
    const rewind = (expectedLastMessageId: string) => first.call("threads.rewind", {
      threadId, messageId, expectedLastMessageId, restoreFiles: false, includeAttachments: false,
    });
    const pending = first.call("threads.draft", { threadId, source: "message", messageId });
    await other.call("threads.send", { threadId, text: "From another computer" });
    await daemon.turns.waitForIdle(threadId);
    const current = await other.call("threads.messages", { threadId });
    expect(current.length).toBeGreaterThan(seen.length);
    expect((await pending).text).toBe("First turn");
    await expect(rewind(seen.at(-1)!.id)).rejects.toThrow("conversation changed");
    expect(await first.call("threads.messages", { threadId })).toEqual(current);
    await expect(rewind(current.at(-1)!.id)).resolves.toMatchObject({ text: "First turn" });
  } finally {
    first.ws.close();
    other.ws.close();
    await daemon.stop();
  }
});

describe("rewind", () => {
  let dir: string;
  /** The worktree of the thread. */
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
    const project = join(dir, "project");
    repo = join(dir, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", project]);
    run(project, "config", "core.autocrlf", "false");
    writeFileSync(join(project, "README.md"), "original\n");
    writeFileSync(join(project, ".gitignore"), "*.log\n");
    run(project, "add", ".");
    run(project, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
    run(project, "worktree", "add", "-q", "-b", "work", repo);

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
    threadId = store.createThread({
      projectId: store.createProject({ name: "p", path: project }).id,
      providerId: "ed",
      model: null,
      mode: "full-access",
      effort: null,
      cwd: repo,
      worktree: { path: repo, branch: "work", baseRef: "main" },
      parentThreadId: null,
    }).id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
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

  it("writes nothing behind a link that was there before the turn", async () => {
    const outside = join(dir, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "data.txt"), "then");
    symlinkSync(outside, join(repo, "linked"), "junction");
    await send("write a.txt one");
    writeFileSync(join(outside, "data.txt"), "edited elsewhere since");

    await threads.rewind(threadId, userMessage("write a.txt one").id, true);
    expect(readFileSync(join(outside, "data.txt"), "utf8")).toBe("edited elsewhere since");
  });

  it("keeps the checkpoint and messages when a saved directory becomes a junction", async () => {
    const outside = join(dir, "outside");
    const folder = join(repo, "saved");
    mkdirSync(outside);
    mkdirSync(folder);
    writeFileSync(join(outside, "a.txt"), "external");
    writeFileSync(join(folder, "a.txt"), "saved");
    await send("write new.txt agent");
    const message = userMessage("write new.txt agent");
    const ref = checkpointRef(threadId, message.turnId!);
    expect(run(repo, "show", `${ref}:saved/a.txt`)).toBe("saved");
    unlinkSync(join(folder, "a.txt"));
    rmSync(folder, { recursive: true });
    symlinkSync(outside, folder, "junction");

    await expect(threads.rewind(threadId, message.id, true)).rejects.toThrow(/saved\/a\.txt through the link saved/);
    expect(await hasCheckpoint(repo, ref)).toBe(true);
    expect(store.listMessages(threadId)[0]?.id).toBe(message.id);
    expect(read("new.txt")).toBe("agent");
    expect(read("saved/a.txt")).toBe("external");

    unlinkSync(folder);
    await expect(threads.rewind(threadId, message.id, true)).resolves.toMatchObject({ restored: true });
    expect(read("saved/a.txt")).toBe("saved");
    expect(read("new.txt")).toBeNull();
    expect(readFileSync(join(outside, "a.txt"), "utf8")).toBe("external");
  });

  it("saves and restores assume-unchanged edits without touching the index at capture", async () => {
    const index = run(repo, "rev-parse", "--git-path", "index");
    run(repo, "update-index", "--assume-unchanged", "README.md");
    const before = readFileSync(index);
    writeFileSync(join(repo, "README.md"), "before the turn\n");
    await send("write README.md agent");
    const message = userMessage("write README.md agent");
    const ref = checkpointRef(threadId, message.turnId!);

    expect(run(repo, "show", `${ref}:README.md`)).toBe("before the turn");
    expect(readFileSync(index)).toEqual(before);
    expect(run(repo, "ls-files", "-v", "README.md")).toBe("h README.md");
    await expect(threads.rewind(threadId, message.id, true)).resolves.toMatchObject({ restored: true });
    expect(read("README.md")).toBe("before the turn\n");
  });

  it("saves the rest when git cannot read something, and leaves that alone", async () => {
    // A repository with no commit yet: git refuses to add it.
    mkdirSync(join(repo, "started"));
    run(join(repo, "started"), "init", "-q");
    writeFileSync(join(repo, "started", "x.txt"), "mine");
    if (process.platform === "win32") writeFileSync(join(repo, "nul"), "");
    await send("write a.txt one; write README.md changed");
    expect(threads.checkpoints(threadId)).toHaveLength(1);

    await threads.rewind(threadId, userMessage("write a.txt one; write README.md changed").id, true);
    expect(read("a.txt")).toBeNull();
    expect(read("README.md")).toBe("original\n");
    expect(read("started/x.txt")).toBe("mine");
    if (process.platform === "win32") expect(readdirSync(repo)).toContain("nul");
  });

  it("writes none of the files left out of a sparse checkout", async () => {
    for (const folder of ["app", "lib"]) {
      mkdirSync(join(repo, folder));
      writeFileSync(join(repo, folder, "a.txt"), "original");
    }
    run(repo, "add", ".");
    run(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "folders");
    run(repo, "sparse-checkout", "set", "app");
    expect(read("lib/a.txt")).toBeNull();
    await send("write app/a.txt agent");

    await threads.rewind(threadId, userMessage("write app/a.txt agent").id, true);
    expect(read("app/a.txt")).toBe("original");
    expect(read("lib/a.txt")).toBeNull();
    expect(run(repo, "status", "--porcelain")).toBe("");
  });

  it("puts back a file renamed by its case alone", async () => {
    await send("write a.txt one");
    run(repo, "mv", "README.md", "Readme.md");
    await threads.rewind(threadId, userMessage("write a.txt one").id, true);
    expect(readdirSync(repo).sort()).toEqual([".git", ".gitignore", "README.md"]);
    expect(read("README.md")).toBe("original\n");
  });

  it("touches only what changed, and leaves no empty folder behind", async () => {
    // Where git would write the lines of the file otherwise.
    run(repo, "config", "core.autocrlf", "true");
    const before = statSync(join(repo, "README.md")).mtimeMs;
    await send("write a.txt one");
    mkdirSync(join(repo, "new", "deep"), { recursive: true });
    writeFileSync(join(repo, "new", "deep", "b.txt"), "two");
    await threads.rewind(threadId, userMessage("write a.txt one").id, true);
    expect(statSync(join(repo, "README.md")).mtimeMs).toBe(before);
    expect(read("README.md")).toBe("original\n");
    expect(readdirSync(repo).sort()).toEqual([".git", ".gitignore", "README.md"]);
  });

  it("saves an edit of the same size, made as late as the last one git saw", async () => {
    writeFileSync(join(repo, "README.md"), "0riginal\n");
    await send("delete README.md");
    await threads.rewind(threadId, userMessage("delete README.md").id, true);
    expect(read("README.md")).toBe("0riginal\n");
  });

  it.each([true, false])("preserves a completed turn that arrived after confirmation (restore files: %s)", async (files) => {
    await send("write a.txt one");
    const id = userMessage("write a.txt one").id;
    const seen = store.lastMessage(threadId)!.id;
    const preview = threads.draft({ source: "message", threadId, messageId: id });
    expect(preview.text).toBe("write a.txt one");
    await send("write b.txt two");
    const was = store.listMessages(threadId);
    const checkpoints = threads.checkpoints(threadId);
    await expect(threads.rewind(threadId, id, files, false, seen)).rejects.toMatchObject({ code: "conflict" });
    expect(store.listMessages(threadId)).toEqual(was);
    expect(threads.checkpoints(threadId)).toEqual(checkpoints);
    expect(read("a.txt")).toBe("one");
    expect(read("b.txt")).toBe("two");

    await expect(threads.rewind(threadId, id, files, false, was.at(-1)!.id)).resolves.toMatchObject({ text: preview.text, restored: files });
    expect(store.listMessages(threadId)).toEqual([]);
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

  it("refuses a new turn or compaction while restoring a checkpoint", async () => {
    await send("write a.txt one");
    const restore = checkpoints.restoreCheckpoint;
    vi.spyOn(checkpoints, "restoreCheckpoint").mockImplementationOnce(async (cwd, ref) => {
      try {
        expect(() => turns.submit(threadId, "write b.txt two")).toThrow(/being rewound/);
        await expect(turns.compact(threadId)).rejects.toThrow(/being rewound/);
      } finally {
        await turns.waitForIdle(threadId);
      }
      return restore(cwd, ref);
    });
    await threads.rewind(threadId, userMessage("write a.txt one").id, true);
    expect(store.listMessages(threadId)).toEqual([]);
    await send("write b.txt two");
    expect(read("b.txt")).toBe("two");
  });

  it("refuses a rewind between a reply and the next queued turn", async () => {
    turns.send(threadId, "write a.txt one");
    turns.submit(threadId, "write b.txt two", [], "queue");
    await turns.waitForIdle(threadId);
    try {
      await expect(threads.rewind(threadId, userMessage("write a.txt one").id, false)).rejects.toThrow(/Stop the turn/);
    } finally {
      await vi.waitFor(() => expect(turns.isBusy(threadId)).toBe(false), { timeout: 10_000 });
    }
    expect(store.listMessages(threadId)).toHaveLength(4);
    expect(read("b.txt")).toBe("two");
  });

  it("gives the files of the message back, and only its own text", async () => {
    turns.send(threadId, "write a.txt one", [{ name: "été.png", mime: "image/png", dataBase64: "aW1n" }, { name: "gone.txt", mime: "text/plain", dataBase64: "eA==" }]);
    await turns.waitForIdle(threadId);
    const sent = userMessage("write a.txt one");
    const gone = sent.parts.find((p) => p.kind === "attachment" && p.name === "gone.txt");
    if (gone?.kind !== "attachment") throw new Error("Missing file path");
    rmSync(gone.path);
    await expect(threads.rewind(threadId, sent.id, false)).rejects.toThrow(/gone\.txt/);
    expect(store.listMessages(threadId)).toHaveLength(2);
    writeFileSync(gone.path, "x");
    expect(await threads.rewind(threadId, sent.id, false)).toEqual({
      text: "write a.txt one",
      attachments: [{ name: "été.png", mime: "image/png", size: 3, dataBase64: "aW1n" }, { name: "gone.txt", mime: "text/plain", size: 1, dataBase64: "eA==" }],
      restored: false,
    });
  });

  it("keeps the conversation and checkpoint when a returned attachment cannot be read", async () => {
    turns.send(threadId, "write a.txt one", [{ name: "notes.txt", mime: "text/plain", dataBase64: "aGk=" }]);
    await turns.waitForIdle(threadId);
    const sent = userMessage("write a.txt one");
    const file = sent.parts.find((part) => part.kind === "attachment")!;
    unlinkSync(file.path);
    mkdirSync(file.path);
    await expect(threads.rewind(threadId, sent.id, true)).rejects.toThrow(/notes\.txt/);
    expect(store.listMessages(threadId)).toHaveLength(2);
    expect(read("a.txt")).toBe("one");
    expect(await hasCheckpoint(repo, checkpointRef(threadId, sent.turnId!))).toBe(true);
  });

  it("keeps the conversation and checkpoint when it cannot reset the session", async () => {
    await send("write a.txt one");
    const sent = userMessage("write a.txt one");
    sqlite.exec("CREATE TEMP TRIGGER fail_reset BEFORE UPDATE ON threads BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    await expect(threads.rewind(threadId, sent.id, false)).rejects.toThrow("disk full");
    expect(store.listMessages(threadId)).toHaveLength(2);
    expect(threads.checkpoints(threadId)).toContain(sent.turnId);
    expect(await hasCheckpoint(repo, checkpointRef(threadId, sent.turnId!))).toBe(true);
    sqlite.exec("DROP TRIGGER fail_reset");
    await expect(threads.rewind(threadId, sent.id, false)).resolves.toMatchObject({ text: "write a.txt one" });
  });

  it("still gives the draft back if Git cannot clean up an unused checkpoint", async () => {
    await send("write a.txt one");
    const sent = userMessage("write a.txt one");
    vi.spyOn(checkpoints, "dropCheckpoints").mockRejectedValueOnce(new Error("git did not start"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(threads.rewind(threadId, sent.id, false)).resolves.toMatchObject({ text: "write a.txt one" });
    expect(store.listMessages(threadId)).toEqual([]);
    expect(store.getThread(threadId)).toMatchObject({ providerSessionId: null, sessions: null });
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
