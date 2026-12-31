import type { Comparison, Message, MessagePart, ProviderInfo, Thread } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { contenderState, groupThreads, nextContender, startingLineup, touchedFiles, workTime } from "./compare.ts";

const thread = (id: string, more: Partial<Thread> = {}) => ({ id, status: "idle", archivedAt: null, parentThreadId: null, ...more }) as Thread;
const message = (role: Message["role"], from: number, to: number, more: Partial<Message> = {}) => ({ role, createdAt: from, updatedAt: to, state: "complete", parts: [], ...more }) as Message;
const text = (t: string): MessagePart => ({ kind: "text", text: t });

describe("contenderState", () => {
  const reply = (...parts: MessagePart[]) => [message("user", 0, 0), message("assistant", 0, 9, { parts })];

  it("tells a stopped reply from a finished one", () => {
    expect(contenderState(thread("a"), reply(text("Done.")))).toBe("done");
    expect(contenderState(thread("a"), reply(text("Half"), text("_Interrupted._")))).toBe("stopped");
    expect(contenderState(thread("a", { status: "error" }), reply())).toBe("failed");
  });

  it("shows a pending approval before the work itself", () => {
    const approval = (status: "pending" | "allowed"): MessagePart => ({ kind: "approval", requestId: "r", toolName: "Edit", title: "Edit", status });
    expect(contenderState(thread("a", { status: "running" }), reply(approval("pending")))).toBe("waiting");
    expect(contenderState(thread("a", { status: "running" }), reply(approval("allowed")))).toBe("working");
  });
});

describe("workTime", () => {
  it("adds up the turns, without the time between them", () => {
    const messages = [message("user", 1000, 1000), message("assistant", 1100, 4000), message("user", 60_000, 60_000), message("assistant", 60_100, 61_000)];
    expect(workTime(messages, 99_000)).toBe(4000);
  });

  it("runs until now while the reply streams", () => {
    expect(workTime([message("user", 1000, 1000), message("assistant", 1100, 1200, { state: "streaming" })], 6000)).toBe(5000);
    expect(workTime([], 6000)).toBe(0);
  });
});

describe("touchedFiles", () => {
  const change = (path: string) => ({ path, status: "modified" as const, staged: false, additions: 1, deletions: 0 });

  it("puts first the files most contenders changed", () => {
    const files = touchedFiles([
      { threadId: "a", uncommitted: 0, files: [change("a.ts"), change("z.ts")] },
      { threadId: "b", uncommitted: 0, files: [change("z.ts")] },
      { threadId: "c", uncommitted: 0, files: null },
    ]);
    expect(files.map((f) => [f.path, [...f.by.keys()]])).toEqual([
      ["z.ts", ["a", "b"]],
      ["a.ts", ["a"]],
    ]);
  });
});

describe("groupThreads", () => {
  const comparison = (id: string, ...threadIds: string[]) => ({ id, threadIds }) as Comparison;

  it("gathers contenders at the place of the latest one, in the order they were picked", () => {
    const list = [thread("new"), thread("b"), thread("mid"), thread("a")];
    const groups = groupThreads(list, [comparison("cmp", "a", "b", "deleted")]);
    expect(groups.map((g) => [g.key, g.threads.map((t) => t.id)])).toEqual([
      ["new", ["new"]],
      ["cmp", ["a", "b"]],
      ["mid", ["mid"]],
    ]);
  });

  it("keeps the threads an agent started with it", () => {
    const list = [thread("sub-a", { parentThreadId: "a" }), thread("sub", { parentThreadId: "plain" }), thread("plain"), thread("b"), thread("a")];
    const groups = groupThreads(list, [comparison("cmp", "a", "b")]);
    expect(groups.map((g) => [g.key, g.threads.map((t) => t.id)])).toEqual([
      ["cmp", ["a", "b", "sub-a"]],
      ["plain", ["sub", "plain"]],
    ]);
  });
});

describe("startingLineup", () => {
  const provider = (id: string, models: string[], more: Partial<ProviderInfo> = {}) =>
    ({ id, models: models.map((m) => ({ id: m, label: m })), defaultModel: models[0], availability: { state: "ready" }, enabled: true, ...more }) as ProviderInfo;
  const first = { providerId: "one", model: "x", effort: "high" };

  it("offers another agent next to the current one", () => {
    const providers = [provider("one", ["x"]), provider("off", ["o"], { enabled: false }), provider("two", ["y"])];
    expect(startingLineup(providers, first, [])).toEqual([first, { providerId: "two", model: "y", effort: null }]);
  });

  it("offers another model when there is a single agent", () => {
    expect(startingLineup([provider("one", ["", "x", "z"])], first, [])).toEqual([first, { ...first, model: "z" }]);
  });

  it("adds an agent that is not in the lineup yet, then other models of the last one", () => {
    const providers = [provider("one", ["x"]), provider("two", ["y", "z"])];
    const both = [first, { providerId: "two", model: "y", effort: null }];
    expect(nextContender(providers, both)).toEqual({ providerId: "two", model: "z", effort: null });
    expect(nextContender(providers, [...both, { providerId: "two", model: "z", effort: null }])).toMatchObject({ providerId: "two", model: "z" });
  });

  it("starts from the last agents compared, but for the ones that are gone", () => {
    const saved = [first, { providerId: "gone", model: null, effort: null }, { providerId: "two", model: null, effort: null }];
    expect(startingLineup([provider("one", ["x"]), provider("two", ["y"])], first, saved)).toEqual([saved[0], saved[2]]);
  });

  it("ignores corrupted entries and limits the restored lineup", () => {
    const providers = [provider("one", ["x"]), provider("two", ["y"])];
    const other = { providerId: "two", model: "y", effort: null };
    expect(startingLineup(providers, first, {})).toEqual([first, other]);
    expect(startingLineup(providers, first, [null, { ...first, model: 42 }, other, first])).toEqual([other, first]);
    expect(startingLineup(providers, first, [first, other, first, other, first])).toEqual([first, other, first, other]);
  });
});
