import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { TurnContext } from "../src/providers/types.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

describe("a turn that ends badly", () => {
  let dir: string;
  let db: ReturnType<typeof openDb>;
  let store: Store;
  let turns: TurnRunner;
  let threadId: string;
  let run: (ctx: TurnContext) => Promise<void>;

  const reply = () => store.listMessages(threadId).at(-1)!;
  const say = async (text: string) => {
    turns.send(threadId, text);
    await turns.waitForIdle(threadId);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-turn-end-"));
    db = openDb(join(dir, "db.sqlite"));
    store = new Store(db.db);
    const project = store.createProject({ name: "p", path: dir });
    threadId = store.createThread({ projectId: project.id, providerId: "a", model: null, mode: "full-access", effort: null, cwd: dir, worktree: null, parentThreadId: null }).id;
    const registry = new ProviderRegistry();
    registry.register({
      descriptor: { id: "a", label: "Agent", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: true, images: false } },
      detect: async () => ({ state: "ready" }),
      runTurn: (ctx) => run(ctx),
    });
    turns = new TurnRunner(store, registry, new EventBus(), { dataDir: dir });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    db.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("does not take the end of the agent for the user's refusal", async () => {
    run = async (ctx) => {
      void ctx.requestApproval({ toolName: "Bash", title: "Run · ls", input: {} });
      throw new Error("stopped");
    };
    await say("go");
    expect(reply()).toMatchObject({ state: "error", parts: [{ kind: "approval", status: "expired" }] });
  });
});
