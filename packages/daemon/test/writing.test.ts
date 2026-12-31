import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { TurnContext } from "../src/providers/types.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";
import * as writing from "../src/writing.ts";

const { cleanLine, smallModel } = writing;

it("only selects an advertised lightweight model", () => {
  const list = (...ids: string[]) => ids.map((id) => ({ id, label: id }));
  expect(smallModel("codex", list("", "gpt-6-sol", "gpt-6-luna"))).toBe("gpt-6-luna");
  expect(smallModel("claude-code", list("opus", "haiku"))).toBe("haiku");
  expect(smallModel("cursor", list("auto", "gemini-4-carbon"))).toBeNull();
  expect(smallModel("cursor", list("claude-haiku-4-5"))).toBe("claude-haiku-4-5");
  expect(smallModel("gemini", list("gemini-3.8-flash", "gemini-3.5-flash-lite"))).toBe("gemini-3.5-flash-lite");
  expect(smallModel("antigravity", list("gemini-4-hydrogen"))).toBe("gemini-4-hydrogen");
  expect(smallModel("mistral-vibe", list("mistral-5-flash", "mistral-5-nano"))).toBe("mistral-5-nano");
});

it("rejects explanations, commands, empty and oversized drafts", () => {
  for (const text of ["", "NONE", "/run", "a\nb", "x".repeat(61)]) expect(cleanLine(text, 60)).toBeNull();
  expect(cleanLine(' "Résumé" ', 60)).toBe("Résumé");
});

let dir: string;
let db: ReturnType<typeof openDb>;
let store: Store;
let turns: TurnRunner;
let id: string;
let enabled: boolean;
let generate: (ctx: TurnContext) => Promise<void>;
const suggestions: string[] = [];
beforeEach(() => {
  enabled = true;
  suggestions.length = 0;
  dir = mkdtempSync(join(tmpdir(), "yume-write-test-"));
  db = openDb(join(dir, "db.sqlite"));
  store = new Store(db.db);
  const project = store.createProject({ name: "p", path: dir });
  id = store.createThread({ projectId: project.id, providerId: "codex", model: null, mode: "full-access", effort: null, cwd: dir, worktree: null, parentThreadId: null }).id;
  const providers = new ProviderRegistry();
  providers.register({
    descriptor: { id: "codex", label: "Agent", command: null, models: [{ id: "gpt-6-luna", label: "Luna" }], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: true, images: false } },
    detect: async () => ({ state: "ready" }),
    runTurn: async (ctx) => {
      if (ctx.textOnly) return generate(ctx);
      ctx.emit({ type: "text", text: "Here is the patch" });
    },
  });
  const bus = new EventBus();
  bus.on("event", (event) => {
    if (event.type === "reply.suggested") suggestions.push(event.text);
  });
  turns = new TurnRunner(store, providers, bus, { dataDir: dir, replySuggestions: () => enabled });
});
afterEach(() => {
  vi.restoreAllMocks();
  db.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

it("writes one title, keeps suggestions out of messages and obeys the switch", async () => {
  const calls: TurnContext[] = [];
  generate = async (ctx) => {
    calls.push(ctx);
    ctx.emit({ type: "text", text: ctx.textOnly === "title" ? "Login fix" : "Test it" });
  };
  turns.send(id, "Fix login please");
  await vi.waitFor(() => expect(suggestions).toEqual(["Test it"]));
  await vi.waitFor(() => expect(store.getThread(id)?.title).toBe("Login fix"));
  expect(store.listMessages(id)).toHaveLength(2);
  expect(calls.some((ctx) => ctx.prompt.includes("Here is the patch"))).toBe(true);
  expect(calls[0]).toMatchObject({ sessionId: null, confined: true, yumeMcp: null, mcpServers: [], model: "gpt-6-luna" });
  expect(calls[0]!.cwd).not.toBe(dir);
  enabled = false;
  turns.send(id, "Another request");
  await turns.waitForIdle(id);
  expect(calls).toHaveLength(2);
});

it("does not hold up a turn or overwrite a rename or offer a stale reply", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let done = 0;
  generate = async (ctx) => {
    await gate;
    ctx.emit({ type: "text", text: "Late" });
    done++;
  };
  turns.send(id, "My first line\nMore");
  await turns.waitForIdle(id);
  expect(store.getThread(id)?.title).toBe("My first line");
  turns.manualTitle(id);
  store.updateThread(id, { title: "New thread" });
  enabled = false;
  turns.send(id, "Second");
  await turns.waitForIdle(id);
  enabled = true;
  release();
  await vi.waitFor(() => expect(done).toBe(2));
  expect(store.getThread(id)?.title).toBe("New thread");
  expect(suggestions).toEqual([]);
});

it("keeps the fallback after generation fails", async () => {
  const fail = vi.fn(async () => { throw new Error("offline"); });
  generate = fail;
  turns.send(id, "First line\nDetails");
  await vi.waitFor(() => expect(fail).toHaveBeenCalledTimes(2));
  expect(store.getThread(id)).toMatchObject({ title: "First line", status: "idle" });
  expect(suggestions).toEqual([]);
});

it("uses the first attachment for a request with only spaces", async () => {
  const write = vi.fn(async () => {});
  generate = write;
  turns.send(id, "  \n ", [{ name: "notes.txt", mime: "text/plain", dataBase64: "aGk=" }]);
  await turns.waitForIdle(id);
  expect(store.getThread(id)?.title).toBe("notes.txt");
  expect(write).not.toHaveBeenCalled();
});

function pendingLine() {
  let release!: (line: string) => void;
  const pending = new Promise<string>((resolve) => { release = resolve; });
  vi.spyOn(writing, "writeLine").mockReturnValue(pending);
  return { release, pending };
}

it("ignores a late title after its request has been rewound", async () => {
  const { release, pending } = pendingLine();
  enabled = false;
  const { turnId } = turns.send(id, "Fix login");
  await turns.waitForIdle(id);
  store.removeMessages(id, store.listMessages(id).map((m) => m.id), [turnId]);
  release("Late title");
  await pending;
  expect(store.getThread(id)?.title).toBe("Fix login");
});

it("does not offer a reply after the conversation was archived", async () => {
  const { release, pending } = pendingLine();
  store.updateThread(id, { title: "Existing" });
  turns.send(id, "Fix login");
  await turns.waitForIdle(id);
  store.updateThread(id, { archivedAt: Date.now() });
  release("Test it");
  await pending;
  expect(suggestions).toEqual([]);
});
