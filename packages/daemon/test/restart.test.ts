import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MessagePart } from "@yume/protocol";
import { openDb } from "../src/db/index.ts";
import { Store } from "../src/store.ts";

const dir = mkdtempSync(join(tmpdir(), "yume-restart-"));
let sqlite: ReturnType<typeof openDb>["sqlite"] | undefined;

afterEach(() => {
  sqlite?.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Opens the database like a daemon that starts. */
function start() {
  sqlite?.close();
  const opened = openDb(join(dir, "db.sqlite"));
  sqlite = opened.sqlite;
  return new Store(opened.db);
}

describe("a daemon stopped mid turn", () => {
  it("leaves no tool running and no approval waiting, and says the reply was cut", () => {
    let store = start();
    const project = store.createProject({ name: "p", path: dir });
    const { id: threadId } = store.createThread({
      projectId: project.id,
      providerId: "mock",
      model: null,
      mode: "approval-required",
      effort: null,
      cwd: dir,
      worktree: null,
      parentThreadId: null,
    });
    const tool: MessagePart = { kind: "tool", toolId: "t1", name: "Bash", title: "Run", input: {}, status: "running" };
    const approval: MessagePart = { kind: "approval", requestId: "a1", toolName: "Edit", title: "Edit", input: {}, status: "pending" };
    const write = (parts: MessagePart[], state: "streaming" | "error" | "complete") => store.insertMessage({ threadId, turnId: null, role: "assistant", parts, state });
    write([{ kind: "text", text: "Done" }], "complete");
    write([approval], "error");
    write([{ kind: "text", text: "Let me run it" }, tool, approval, { kind: "compaction", status: "running" }], "streaming");
    store.updateThread(threadId, { status: "running" });

    store = start();
    const [done, older, cut] = store.listMessages(threadId);
    expect(store.getThread(threadId)?.status).toBe("idle");
    expect(done).toMatchObject({ state: "complete", parts: [{ text: "Done" }] });
    expect(older).toMatchObject({ state: "error", parts: [{ kind: "approval", status: "expired" }] });
    expect(cut!.state).toBe("error");
    expect(cut!.parts).toMatchObject([
      { text: "Let me run it" },
      { kind: "tool", status: "error" },
      { kind: "approval", status: "expired" },
      { kind: "compaction", status: "failed" },
      { text: "_Interrupted._" },
    ]);

    // Starting again adds nothing.
    expect(start().listMessages(threadId)).toEqual([done, older, cut]);
  });
});
