import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Terminal } from "@xterm/headless";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, ProviderInfo, Thread } from "@yume/protocol";
import { en as desktop } from "@yume/desktop/src/i18n/en.ts";
import { TerminalOutput } from "@yume/desktop/src/lib/terminal-output.ts";
import { listTerminals } from "@yume/desktop/src/lib/terminal-sessions.ts";
import { de } from "../src/i18n/de.ts";
import { en, type MobileMessages } from "../src/i18n/en.ts";
import { es } from "../src/i18n/es.ts";
import { fr } from "../src/i18n/fr.ts";
import { batcher } from "../src/lib/batch.ts";
import { modelLabel } from "../src/lib/choices.ts";
import { ageOf, bytesOf, listSections, matchesQuery, sectionsOf } from "../src/lib/format.ts";
import { codeSpans, linesOf, spansOf } from "../src/lib/highlight.ts";
import { discoverTerminal, EMPTY_INPUT, paletteColor, runsOf, terminalChoices, TerminalEvents, TerminalInput } from "../src/lib/terminal.ts";
import { streamingReply, textOf, threadRows } from "../src/lib/thread-rows.ts";

const t = { ...desktop, mobile: en };
const NOW = new Date(2026, 5, 15, 14).getTime();
const HOUR = 3_600_000;

const thread = (id: string, patch: Partial<Thread> = {}): Thread => ({
  id,
  projectId: "p",
  title: id,
  providerId: "mock",
  model: null,
  status: "idle",
  mode: "approval-required",
  effort: null,
  cwd: "/work",
  worktree: null,
  parentThreadId: null,
  bakuId: null,
  archivedAt: null,
  providerSessionId: null,
  sessions: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...patch,
});

describe("the list of threads", () => {
  it("puts sub-agents under their thread, and those of today first", () => {
    const list = [thread("old", { updatedAt: NOW - 48 * HOUR }), thread("today"), thread("child", { parentThreadId: "old", updatedAt: NOW - HOUR }), thread("gone", { archivedAt: NOW }), thread("baku", { bakuId: "b" })];
    const shape = sectionsOf(list, "", NOW).map((s) => [s.key, s.lines.map((l) => (l.nested ? `> ${l.thread.id}` : l.thread.id))]);
    // A sub-agent at work brings its thread to today.
    expect(shape).toEqual([
      ["bakus", ["baku"]],
      ["today", ["old", "> child", "today"]],
      ["archive", ["gone"]],
    ]);
  });

  it("keeps matching Bakus separate from ordinary search results", () => {
    const rows = [thread("dream", { bakuId: "b", title: "Night watch" }), thread("ordinary", { title: "Night" })];
    expect(sectionsOf(rows, "night", NOW).map((s) => s.key)).toEqual(["bakus", "earlier"]);
    expect(sectionsOf(rows, "other", NOW)).toEqual([]);
    expect(sectionsOf(rows, "luna", NOW, { bakus: new Map([["b", "Luna"]]), groupByProject: true }).map((s) => s.key)).toEqual(["bakus"]);
  });

  it("shows a sub-agent whose thread is archived on its own", () => {
    const [today] = sectionsOf([thread("parent", { archivedAt: NOW }), thread("child", { parentThreadId: "parent" })], "", NOW);
    expect(today!.lines).toMatchObject([{ thread: { id: "child" }, nested: false }]);
  });

  it("uses the most recent family activity but keeps siblings in creation order", () => {
    const old = NOW - 48 * HOUR;
    const list = [
      thread("grandchild", { parentThreadId: "first" }),
      thread("other", { updatedAt: NOW - HOUR }),
      thread("second", { parentThreadId: "parent", createdAt: old + 2, updatedAt: old + 2 }),
      thread("first", { parentThreadId: "parent", createdAt: old + 1, updatedAt: old + 1 }),
      thread("parent", { createdAt: old, updatedAt: old }),
    ];
    const sections = sectionsOf(list, "", NOW);
    expect(sections.map((s) => s.key)).toEqual(["today"]);
    expect(sections[0]!.lines.map((l) => l.thread.id)).toEqual(["parent", "first", "grandchild", "second", "other"]);
  });

  it("walks long chains of sub-agents without growing the call stack", () => {
    const list = Array.from({ length: 4000 }, (_, i) => thread(String(i), { parentThreadId: i ? String(i - 1) : null }));
    const lines = sectionsOf(list, "", NOW)[0]!.lines;
    expect(lines).toHaveLength(list.length);
    expect(lines.at(-1)).toMatchObject({ thread: { id: "3999" }, nested: true });
  });

  it("finds titles whatever the accents and the order of the words", () => {
    expect(matchesQuery("connexion reparer")("Réparer la connexion")).toBe(true);
    expect(matchesQuery("connexion mobile")("Réparer la connexion")).toBe(false);
    expect(sectionsOf([thread("a", { title: "Été" }), thread("b", { title: "Hiver", archivedAt: 1 })], "ete", NOW).map((s) => s.key)).toEqual(["earlier"]);
  });

  it("finds a quoted phrase within a title, project or branch", () => {
    const rows = [
      thread("a", { title: "Réparer la connexion" }),
      thread("b", { title: "La connexion à réparer" }),
      thread("c", { title: "Réparer" }),
      thread("d", { title: "Other", worktree: { branch: "fix/sidebar", baseRef: "main", path: "/work/d" } }),
    ];
    const projects = new Map([["p", "la connexion"]]);
    const ids = (q: string) => sectionsOf(rows, q, NOW, { projects }).flatMap((s) => s.lines.map((l) => l.thread.id));
    for (const q of ['"reparer la connexion"', "« Réparer la connexion »", "“réparer la connexion”", "„reparer la connexion“"]) {
      expect(ids(q)).toEqual(["a"]);
    }
    expect(ids('"FIX/side"')).toEqual(["d"]);
    expect(ids("connexion reparer").sort()).toEqual(["a", "b", "c"]);
    expect(ids("\u0301\u0300")).toEqual([]);
  });

  it("groups by the root project in order of recent activity, even for cross-project sub-agents", () => {
    const list = [
      thread("child", { projectId: "q", parentThreadId: "parent" }),
      thread("other", { projectId: "q" }),
      thread("parent"),
      thread("chat", { projectId: "scratch" }),
      thread("older", { updatedAt: NOW - 48 * HOUR }),
      thread("gone", { archivedAt: NOW }),
      thread("bot", { bakuId: "b" }),
    ];
    const sections = sectionsOf(list, "", NOW, { groupByProject: true });
    expect(sections.map((s) => [s.key, s.lines.map((l) => l.thread.id)])).toEqual([
      ["bakus", ["bot"]],
      ["project:p", ["parent", "child", "older"]],
      ["project:q", ["other"]],
      ["project:scratch", ["chat"]],
      ["archive", ["gone"]],
    ]);
    expect(sections[1]!.lines[1]!.nested).toBe(true);
    expect(sections.flatMap((s) => s.lines)).toHaveLength(list.length);
  });

  it("keeps a family together under the activity of any member", () => {
    const list = [
      thread("parent"), thread("child", { parentThreadId: "parent", status: "running" }),
      thread("compact", { status: "compacting" }), thread("asked", { status: "running" }),
      thread("error", { status: "error", projectId: "q" }), thread("idle"),
      thread("bot", { bakuId: "b", status: "running" }), thread("gone", { archivedAt: NOW, status: "error" }),
    ];
    const asking = new Set(["asked"]);
    for (const groupByProject of [false, true]) {
      const selected = (filter: "working" | "attention") =>
        sectionsOf(list, "", NOW, { filter, asking, groupByProject }).flatMap((s) => s.lines.map((line) => line.thread.id));
      expect(selected("working")).toEqual(["bot", "parent", "child", "compact", "asked"]);
      expect(selected("attention")).toEqual(["asked", "error"]);
      asking.add("child");
      expect(selected("attention")).toEqual(["parent", "child", "asked", "error"]);
      asking.delete("child");
    }
  });

  it("puts a whole family at its newest pin once, without disturbing other sections", () => {
    const list = [
      thread("child", { parentThreadId: "parent", status: "running" }),
      thread("ordinary", { projectId: "q" }), thread("parent"), thread("second"), thread("first"),
      thread("bot", { bakuId: "b" }), thread("gone", { archivedAt: NOW }),
    ];
    const pins = ["missing", "first", "child", "second", "parent", "gone"];
    for (const groupByProject of [false, true]) {
      const sections = sectionsOf(list, "", NOW, { groupByProject, pins });
      expect(sections.map((s) => [s.key, s.lines.map((l) => l.thread.id)])).toEqual([
        ["pinned", ["first", "parent", "child", "second"]], ["bakus", ["bot"]],
        [groupByProject ? "project:q" : "today", ["ordinary"]], ["archive", ["gone"]],
      ]);
      expect(sections[0]!.lines[2]).toMatchObject({ nested: true, pinned: true });
      const active = sectionsOf(list, "parent", NOW, { groupByProject, pins: ["child"], filter: "working" });
      expect(active.map((s) => s.key)).toEqual(["pinned"]);
      expect(active[0]!.lines.map(({ thread, pinned }) => [thread.id, pinned])).toEqual([["parent", false], ["child", true]]);
    }
  });

  it("keeps every contender beside a new reply in the chosen order even with several pins", () => {
    const list = [
      thread("two"), thread("other"), thread("child", { parentThreadId: "one", status: "running" }),
      thread("one"), thread("archived", { archivedAt: NOW }), thread("read"),
    ];
    const comparisons = [{
      id: "c", title: "Compare", projectId: "p", threadIds: ["one", "two"], baseRef: "main", baseCommit: "abc", keptThreadId: null, createdAt: NOW,
    }];
    const unread = new Set(["two", "other", "archived"]);
    for (const pins of [[], ["two", "one"], ["child"]]) {
      const options = { pins, comparisons, unread, groupByProject: true, filter: "unread" as const };
      const sections = sectionsOf(list, "", NOW, options);
      expect(sections.map((s) => s.key)).toEqual(pins.length ? ["pinned", "project:p"] : ["project:p"]);
      expect(sections.flatMap((s) => s.lines.map((l) => [l.thread.id, l.unread]))).toEqual([
        ["one", false], ["child", false], ["two", true], ["other", true],
      ]);
      const comparison = sectionsOf(list, "one", NOW, options);
      expect(comparison.flatMap((s) => s.lines.map((l) => l.thread.id))).toEqual(["one", "child", "two"]);
      expect(sectionsOf(list, "", NOW, { ...options, unread: new Set() })).toEqual([]);
    }
  });

  it("keeps a comparison in the chosen order when a contender or a sub-agent matches", () => {
    const list = [
      thread("two", { status: "running" }), thread("unrelated"), thread("one"),
      thread("child", { parentThreadId: "one", status: "error", projectId: "q" }),
    ];
    const comparison = {
      id: "c", title: "Task", projectId: "p", threadIds: ["one", "two"], baseRef: "main", baseCommit: "abc", keptThreadId: null, createdAt: NOW,
    };
    for (const filter of ["attention", "working"] as const) {
      const selected = sectionsOf(list, "task", NOW, { comparisons: [comparison], groupByProject: true, filter });
      expect(selected.map((s) => s.key)).toEqual(["project:p"]);
      expect(selected[0]!.lines.map(({ thread, nested }) => [thread.id, nested])).toEqual([["one", false], ["child", true], ["two", false]]);
    }
  });

  it("keeps damaged parent links reachable only once", () => {
    const list = [thread("a", { parentThreadId: "b" }), thread("b", { parentThreadId: "a" })];
    expect(sectionsOf(list, "", NOW).flatMap((s) => s.lines.map((l) => l.thread.id))).toEqual(["a", "b"]);
  });

  it("searches across project names, worktree branches and titles while keeping family context", () => {
    const projects = new Map([["p", "Café"], ["q", "Café"], ["scratch", "Chats"]]);
    const list = [
      thread("parent"),
      thread("Fix", { parentThreadId: "parent", worktree: { branch: "feature/login", baseRef: "main", path: "/work" } }),
      thread("other", { projectId: "q" }), thread("chat", { projectId: "scratch" }),
    ];
    const found = (query: string) => sectionsOf(list, query, NOW, { projects, groupByProject: true });
    expect(found("cafe").map((s) => s.projectId)).toEqual(["p", "q"]);
    expect(found("login CAFE fix")[0]?.lines.map((l) => l.thread.id)).toEqual(["parent", "Fix"]);
    expect(found("chats")[0]?.projectId).toBe("scratch");
    expect(found("nonexistent")).toEqual([]);
  });

  it("keeps one row per thread across filtered title and message results", () => {
    const list = [
      thread("report"), thread("parent", { projectId: "q" }),
      thread("child", { projectId: "q", parentThreadId: "parent", status: "error" }),
      thread("bot", { bakuId: "b" }), thread("gone", { archivedAt: NOW }),
    ];
    const hits = ["missing", "report", "child", "child", "bot", "gone"].map((threadId, i) => ({
      threadId, messageId: String(i), before: "a ", match: "report", after: " arrived",
    }));
    const sections = sectionsOf(list, "report", NOW, { hits });
    expect(sections.map((s) => [s.key, s.lines.map((l) => l.thread.id)])).toEqual([
      ["bakus", ["bot"]], ["earlier", ["report"]], ["messages", ["parent", "child"]], ["archive", ["gone"]],
    ]);
    expect(sections[1]!.lines[0]!.hit).toBeUndefined();
    expect(sections[2]!.lines[1]!.hit?.messageId).toBe("2");
    const filtered = sectionsOf(list, "report", NOW, { hits, filter: "attention", groupByProject: true });
    expect(filtered.map((s) => s.key)).toEqual(["project:q"]);
    expect(filtered[0]!.lines.map((l) => l.thread.id)).toEqual(["parent", "child"]);
    expect(filtered[0]!.lines[1]!.hit).toBe(hits[2]);
    expect(sectionsOf(list, "report", NOW, { hits, filter: "working" })).toEqual([]);
    expect(sectionsOf(list, "   ", NOW, { hits }).flatMap((s) => s.lines).some((l) => l.hit)).toBe(false);
  });

  it("folds the sub-agents of a thread into its row, and shows them again in a search", () => {
    const agents = Array.from({ length: 9 }, (_, i) => thread(`agent-${i}`, { parentThreadId: "parent", createdAt: NOW + i, status: i === 2 ? "running" : "idle" }));
    const rows = [thread("parent"), ...agents, thread("deep", { parentThreadId: "agent-0", status: "error" }), thread("other")];
    const found = sectionsOf(rows, "", NOW);
    const lines = (folded: string[], filtered = false) => listSections(found, new Set(), filtered, new Set(folded))[0]!.data;
    const ids = (folded: string[], filtered = false) => lines(folded, filtered).map((l) => l.thread.id);
    expect(ids([])).toEqual(["parent", "agent-0", "deep", ...agents.slice(1).map((t) => t.id), "other"]);
    expect(lines([])[2]).toMatchObject({ depth: 2, guides: [true, false] });
    expect(ids(["agent-0"])).not.toContain("deep");
    expect(ids(["parent"])).toEqual(["parent", "other"]);
    expect(lines(["parent"])[0]).toMatchObject({ children: 10, working: 1, folded: true });
    expect(ids(["parent"], true)).toEqual(ids([]));
  });

  it("temporarily reveals collapsed projects and the archive when filtering", () => {
    const rows = [thread("one"), thread("two", { projectId: "q" }), thread("gone", { archivedAt: NOW })];
    const found = sectionsOf(rows, "", NOW, { groupByProject: true });
    const closed = new Set(["project:p", "archive"]);
    const display = (filtered: boolean) => listSections(found, closed, filtered).map((s) => [s.count, s.data.length, s.expanded]);
    expect(display(false)).toEqual([[1, 0, false], [1, 1, true], [1, 0, false]]);
    expect(display(true)).toEqual([[1, 1, true], [1, 1, true], [1, 1, true]]);
    expect(display(false)).toEqual([[1, 0, false], [1, 1, true], [1, 0, false]]);
  });

  it("groups archived families with grandchildren and folds them like open ones", () => {
    const rows = [
      thread("grandchild", { parentThreadId: "child", title: "Deep audit", archivedAt: NOW - 3, createdAt: NOW - 1 }),
      thread("child", { parentThreadId: "parent", archivedAt: NOW - 2, createdAt: NOW - 2 }),
      thread("parent", { archivedAt: NOW - 1, createdAt: NOW - 3 }),
      thread("open-parent"),
      thread("archived-orphan", { parentThreadId: "open-parent", archivedAt: NOW - 10 }),
    ];
    const archive = sectionsOf(rows, "", NOW).find((s) => s.key === "archive")!;
    expect(archive.lines.map((l) => [l.thread.id, l.nested, l.depth])).toEqual([
      ["parent", false, 0], ["child", true, 1], ["grandchild", true, 2], ["archived-orphan", false, 0],
    ]);
    const unfolded = listSections([archive], new Set(), false, new Set())[0]!.data;
    expect(unfolded.map((l) => [l.thread.id, l.children, l.guides])).toEqual([
      ["parent", 2, []], ["child", 1, [false]], ["grandchild", 0, [false, false]], ["archived-orphan", 0, []],
    ]);
    const folded = listSections([archive], new Set(), false, new Set(["parent"]))[0]!.data;
    expect(folded.map((l) => [l.thread.id, l.folded, l.children])).toEqual([
      ["parent", true, 2], ["archived-orphan", false, 0],
    ]);
    const matched = sectionsOf(rows, "deep audit", NOW).find((s) => s.key === "archive")!;
    expect(matched.lines.map((l) => l.thread.id)).toEqual(["parent", "child", "grandchild"]);
  });

  it("names a resolved default model when a thread has a null model selection", () => {
    const agents = [
      { id: "mistral-vibe", label: "Mistral Vibe CLI", defaultModel: null, models: [{ id: "", label: "Default model", hint: "Mistral Large 4", resolved: "mistral-large-4-0" }] },
      { id: "claude-code", label: "Claude Code", defaultModel: "claude-sonnet-5-5", models: [{ id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }] },
      { id: "cursor", label: "Cursor", defaultModel: null, models: [{ id: "", label: "Default model", hint: "config.toml" }] },
    ] as ProviderInfo[];
    const pick = (providerId: string, model: string | null = null) => ({ providerId, model, effort: null, mode: "approval-required" as const });
    expect(modelLabel(agents, pick("mistral-vibe"), t)).toBe("Large 4");
    expect(modelLabel(agents, pick("claude-code"), t)).toBe("Sonnet 5.5");
    expect(modelLabel(agents, pick("cursor"), t)).toBe(t.welcome.configured);
  });

  it("says how long ago, and how large", () => {
    expect([10_000, 50_000, 5 * 60_000, 3 * HOUR, 50 * HOUR].map((ago) => ageOf(NOW - ago, NOW, t))).toEqual(["now", "1m", "5m", "3h", "2d"]);
    expect(ageOf(NOW - 240 * HOUR, NOW, t)).toBe("5/6");
    expect([512, 20_480, 3 * 1024 * 1024].map((n) => bytesOf(n, t))).toEqual(["512 B", "20 KB", "3.0 MB"]);
  });
});

describe("the conversation", () => {
  const message = (id: string, patch: Partial<Message>): Message => ({ id, threadId: "t", turnId: null, role: "assistant", parts: [], state: "complete", createdAt: 0, updatedAt: 0, ...patch });
  const tool = { kind: "tool", toolId: "1", name: "Read", title: "Read · a.ts", category: "read", status: "done" } as const;

  it("is cut into lines, latest first, that stay the same while their message does", () => {
    const asked = message("u", { role: "user", parts: [{ kind: "text", text: "Hi" }] });
    const reply = message("a", { parts: [{ kind: "text", text: "Looking" }, tool, tool, { kind: "text", text: "Done" }] });
    const rows = threadRows([asked, reply]);
    expect(rows.map((r) => r.key)).toEqual(["a:3:single", "a:1:work", "a:0:single", "u"]);
    expect(rows.map((r) => r.last)).toEqual([true, false, false, true]);
    const next = threadRows([asked, { ...reply, parts: [...reply.parts, tool] }]);
    expect(next.at(-1)).toBe(rows.at(-1));
    expect(new Set(next.map((r) => r.key)).size).toBe(next.length);
    expect(textOf(reply)).toBe("Looking\n\nDone");
  });

  it("keeps progress on an empty reply, reasoning and tools until the turn ends", () => {
    const reply = message("live", { state: "streaming" });
    expect(streamingReply([reply])).toBe(reply);
    reply.parts.push({ kind: "reasoning", text: "Thinking" });
    expect(streamingReply([reply])).toBe(reply);
    reply.parts.push({ ...tool, status: "running" });
    expect(streamingReply([reply])).toBe(reply);
    expect(streamingReply([{ ...reply, state: "complete" }])).toBeNull();
    expect(streamingReply([{ ...reply, state: "error" }])).toBeNull();
  });

  it("copies what a stopped reply said, and has a line for one that said nothing", () => {
    expect(textOf(message("a", { parts: [{ kind: "text", text: "Two **steps\n\n_Interrupted._" }] }))).toBe("Two **steps**");
    const failed = message("b", { state: "error" });
    expect(threadRows([failed])).toEqual([{ key: "b", message: failed, group: null, last: true }]);
    expect(threadRows([message("c", { state: "streaming" })])).toEqual([]);
  });
});

describe("code", () => {
  it("is colored, and loses nothing of its text", () => {
    const code = `const a = "<b> & 'c'"; // 1 < 2\nreturn 42;`;
    const spans = codeSpans("ts", code);
    expect(spans.map((s) => s.text).join("")).toBe(code);
    expect(spans.find((s) => s.text.startsWith("const"))?.tone).toBe("keyword");
    expect(spans.find((s) => s.text.includes("<b>"))?.tone).toBe("string");
    expect(spans.find((s) => s.text.includes("1 < 2"))?.tone).toBe("comment");
  });

  it("keeps the color of a span around an unknown one", () => {
    expect(spansOf('<span class="hljs-string">a<span class="hljs-subst">b</span></span>c')).toEqual([
      { text: "ab", tone: "string" },
      { text: "c", tone: null },
    ]);
  });

  it("is cut into lines", () => {
    expect(linesOf([{ text: "a\n\nb", tone: "comment" }, { text: "c", tone: null }])).toEqual([[{ text: "a", tone: "comment" }], [], [{ text: "b", tone: "comment" }, { text: "c", tone: null }]]);
  });
});

describe("events for the selected shell", () => {
  const data = (terminalId: string, text: string, threadId = "thread") => ({ type: "terminal.data" as const, threadId, terminalId, data: text });
  const exit = (terminalId: string, threadId = "thread") => ({ type: "terminal.exit" as const, threadId, terminalId, exitCode: 0 });

  it("requires a deliberate refresh on reconnect when the daemon cannot list its shells", async () => {
    const old = await listTerminals(async () => { throw new Error("Unknown method: terminal.list"); }, new Set());
    const shell = { slot: 1, terminalId: "before", shell: "sh" };
    const first = { slot: 1, terminalId: null };
    expect(discoverTerminal(old, null)).toEqual(first);
    expect(discoverTerminal(old, shell)).toBeNull();
    expect(discoverTerminal(old, first)).toBeNull();
    expect(discoverTerminal(old, { ...shell, slot: 3 })).toBeNull();
    expect(discoverTerminal([shell], shell)).toEqual(shell);
    expect(discoverTerminal([{ ...shell, terminalId: "changed" }], shell)).toBeNull();
  });

  it("only shows live alternatives, including a deliberate fallback after a daemon downgrade", () => {
    const first = { slot: 1, terminalId: "one", shell: "sh" };
    const last = { slot: 4, terminalId: "four", shell: "sh" };
    expect(terminalChoices(null, 1, false)).toEqual([]);
    expect(terminalChoices([last], 4, false)).toEqual([]);
    expect(terminalChoices([first, last], 4, false)).toEqual([first, last]);
    expect(terminalChoices([first], 4, true)).toEqual([first]);
    // The failed tab still needs a way to reach the last live shell.
    expect(terminalChoices([first], 4, false)).toEqual([first]);
    expect(terminalChoices([], 4, true)).toEqual([]);
    expect(terminalChoices(null, 4, true)).toEqual([{ slot: 1, terminalId: null, shell: "" }]);
  });

  it("only writes the selected shell's live data and ignores stale exits", () => {
    const write = vi.fn();
    const closed = vi.fn();
    const events = new TerminalEvents("thread", write, closed);
    events.receive(data("mine", "in backlog"));
    events.receive(exit("other"));
    expect(events.attach("mine")).toBe(true);
    events.receive(data("mine", "wrong thread", "elsewhere"));
    events.receive(data("other", "sibling"));
    events.receive(exit("other"));
    events.receive(exit("mine", "elsewhere"));
    events.receive(data("mine", "live"));
    expect(events.terminalId).toBe("mine");
    expect(closed).not.toHaveBeenCalled();
    events.receive(exit("mine"));
    events.receive(data("mine", "late"));
    events.receive(exit("mine"));
    expect(write.mock.calls).toEqual([["live", undefined]]);
    expect(closed).toHaveBeenCalledOnce();
    expect(events.terminalId).toBeNull();
  });

  it("never enables input if the chosen shell exits before opening or the screen leaves", () => {
    const closed = vi.fn();
    const events = new TerminalEvents("thread", vi.fn(), closed);
    events.receive(exit("chosen"));
    expect(events.attach("chosen")).toBe(false);
    expect(events.terminalId).toBeNull();
    expect(closed).toHaveBeenCalledOnce();
    const stale = new TerminalEvents("thread", vi.fn(), closed);
    stale.detach();
    expect(stale.attach("chosen")).toBe(false);
    expect(stale.terminalId).toBeNull();
    expect(closed).toHaveBeenCalledOnce();
  });
});

describe("the terminal keyboard", () => {
  function keyboard() {
    let state = EMPTY_INPUT;
    const failed = vi.fn();
    const keys = new TerminalInput((next) => (state = next), failed);
    keys.type("git status");
    return { keys, failed, read: () => state };
  }

  it.each(["enter", "tab"] as const)("keeps the line until the shell accepts %s", async (key) => {
    const { keys, read, failed } = keyboard();
    await keys.press(key);
    expect(read()).toEqual({ typed: "git status", ready: false, pending: false });
    const write = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({});
    keys.connect(write);
    await keys.press(key);
    expect(read()).toEqual({ typed: "git status", ready: true, pending: false });
    expect(failed).toHaveBeenCalledOnce();
    await keys.press(key);
    expect(write).toHaveBeenCalledWith(key === "enter" ? "git status\r" : "git status\t");
    expect(read()).toEqual({ typed: "", ready: true, pending: false });
  });

  it("ignores a second submit but allows Ctrl+C and edits while the command travels", async () => {
    const { keys, read } = keyboard();
    let accept!: () => void;
    const write = vi.fn().mockReturnValueOnce(new Promise<void>((done) => (accept = done))).mockResolvedValue({});
    keys.connect(write);
    const sending = keys.press("enter");
    await keys.press("enter");
    await keys.press("tab");
    await keys.press("ctrlC");
    expect(write.mock.calls).toEqual([["git status\r"], ["\x03"]]);
    expect(read().pending).toBe(true);
    keys.type("git status --short");
    accept();
    await sending;
    expect(read()).toEqual({ typed: "git status --short", ready: true, pending: false });
  });

  it("ignores the result of a command from a disconnected shell", async () => {
    const { keys, read, failed } = keyboard();
    keys.connect(async () => {});
    const sent = keys.press("enter");
    keys.connect(null);
    keys.connect(async () => { throw new Error("Old shell"); });
    const rejected = keys.press("tab");
    keys.connect(async () => {});
    await Promise.all([sent, rejected]);
    expect(failed).not.toHaveBeenCalled();
    expect(read()).toEqual({ typed: "git status", ready: true, pending: false });
  });

  it("isolates each slot's draft, ignores keys while switching and does not send anything on reconnect", async () => {
    const { keys, read } = keyboard();
    const first = vi.fn().mockResolvedValue({});
    const other = vi.fn().mockResolvedValue({});
    keys.connect(first, "one");
    keys.select(3);
    expect(read()).toEqual(EMPTY_INPUT);
    keys.type("pwd");
    await keys.press("enter");
    await keys.press("ctrlC");
    keys.connect(other, "three");
    keys.select(1);
    expect(read()).toEqual({ typed: "git status", pending: false, ready: false });
    keys.connect(first, "one");
    keys.connect(null);
    keys.select(1);
    keys.connect(first, "one");
    expect(read().typed).toBe("git status");
    expect(first).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    keys.select(3);
    keys.connect(other, "three");
    await keys.press("enter");
    expect(other.mock.calls).toEqual([["pwd\r"]]);
    keys.select(1);
    expect(read().typed).toBe("git status");
    keys.select(3);
    expect(read().typed).toBe("");
  });

  it("keeps a late acknowledgement from changing a new send through the same writer", async () => {
    const { keys, read, failed } = keyboard();
    const slow = Promise.withResolvers<void>();
    const latest = Promise.withResolvers<void>();
    const write = vi.fn().mockReturnValueOnce(slow.promise).mockReturnValueOnce(latest.promise);
    keys.connect(write, "one");
    const sent = keys.press("enter");
    keys.select(4);
    keys.type("git status");
    keys.connect(write, "four");
    const second = keys.press("tab");
    slow.resolve();
    await sent;
    expect(read()).toEqual({ typed: "git status", pending: true, ready: true });
    latest.reject(new Error("Offline"));
    await second;
    expect(read()).toEqual({ typed: "git status", pending: false, ready: true });
    expect(failed).toHaveBeenCalledOnce();
  });

  it("asks before offering an old draft to a different shell that reused its number", () => {
    const { keys, read } = keyboard();
    keys.connect(async () => {}, "old");
    expect(keys.needsConfirmation(1, "old")).toBe(false);
    expect(keys.needsConfirmation(1, "new")).toBe(true);
    keys.select(2);
    expect(keys.needsConfirmation(1, "new")).toBe(true);
    expect(keys.needsConfirmation(2, "other")).toBe(false);
    keys.select(1);
    expect(read().typed).toBe("git status");
    keys.type("");
    expect(keys.needsConfirmation(1, "new")).toBe(false);
  });

  it.each(["exit", "disconnect"] as const)("blocks a replacement shell from taking an unsent command after %s", async (reason) => {
    const { keys, read } = keyboard();
    const replacement = vi.fn().mockResolvedValue({});
    keys.connect(async () => {}, "old");
    keys.connect(null);
    if (reason === "disconnect") keys.select(1);
    expect(keys.needsConfirmation(1, null)).toBe(true);
    keys.select(1);
    keys.connect(replacement, "new");
    await keys.press("enter");
    await keys.press("tab");
    expect(replacement).not.toHaveBeenCalled();
    expect(read()).toEqual({ typed: "git status", ready: false, pending: false });
    expect(keys.needsConfirmation(1, "new")).toBe(true);
    keys.connect(replacement, "new", true);
    expect(read()).toEqual({ typed: "git status", ready: true, pending: false });
    expect(replacement).not.toHaveBeenCalled();
    await keys.press("enter");
    expect(replacement.mock.calls).toEqual([["git status\r"]]);
  });
});

describe("the terminal", () => {
  it("keeps a prompt at its old width until a phone rotation reaches the shell", async () => {
    const screen = new Terminal({ cols: 40, rows: 8, allowProposedApi: true });
    const next = { cols: 20, rows: 6 };
    let acknowledge!: () => void;
    const resized = new Promise<void>((done) => { acknowledge = done; });
    const fit = async () => {
      await resized;
      await output.confirmSize(next);
    };
    const output = new TerminalOutput(screen, fit);
    try {
      const start = output.restore({ backlog: "" });
      output.write("left\x1b[30Gend\r\n", { cols: 40, rows: 8 });
      expect(output.ready).toBe(false);
      expect(screen.cols).toBe(40);
      output.write("", next);
      acknowledge();
      await start;
      expect(output.ready).toBe(true);
      expect([screen.cols, screen.rows]).toEqual([20, 6]);
      expect(screen.buffer.active.getLine(1)!.translateToString(true)).toBe(" ".repeat(9) + "end");
    } finally {
      output.dispose();
      screen.dispose();
    }
  });

  it("draws the same result live and after reconnect when another viewer resizes before an ANSI erase", async () => {
    const make = () => new Terminal({ cols: 90, rows: 8, allowProposedApi: true });
    const text = (screen: Terminal) => Array.from({ length: screen.buffer.active.length }, (_, i) =>
      screen.buffer.active.getLine(i)!.translateToString(true)).filter(Boolean);
    const live = make();
    const replay = make();
    const output = new TerminalOutput(live, () => live.resize(90, 8));
    const saved = new TerminalOutput(replay, () => replay.resize(90, 8));
    const phone = { cols: 30, rows: 6 };
    const desktop = { cols: 90, rows: 8 };
    const first = "x".repeat(40);
    const second = "\r\x1b[2Kdone\r\n";
    const last = "after";
    try {
      const events = new TerminalEvents("thread", (data, size) => output.write(data, size), () => {});
      events.attach("shell");
      await output.restore({ backlog: "" });
      const write = (data: string, size: typeof desktop) =>
        events.receive({ type: "terminal.data", threadId: "thread", terminalId: "shell", data, size });
      write(first, phone);
      write(second, phone);
      write(last, desktop);
      await saved.restore({ backlog: first + second + last, sizes: [
        { ...phone, length: first.length + second.length }, { ...desktop, length: last.length },
      ] });
      await vi.waitFor(() => expect(text(live)).toContain("after"));
      expect(text(replay)).toContain("x".repeat(30));
      expect(text(live)).toEqual(text(replay));
      expect(live.cols).toBe(90);
    } finally {
      output.dispose();
      saved.dispose();
      live.dispose();
      replay.dispose();
    }
  });

  it("replays cursor movements at the original width before fitting the phone", async () => {
    const screen = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
    const output = new TerminalOutput(screen, () => screen.resize(32, 6));
    const first = "left\x1b[30Gend\r\n";
    const restoring = output.restore({
      backlog: first + "next",
      sizes: [{ cols: 40, rows: 4, length: first.length }, { cols: 20, rows: 4, length: 4 }],
    });
    output.write(" line");
    await restoring;
    await new Promise<void>((done) => screen.write("\r\n", done));
    const text = Array.from({ length: screen.buffer.active.length }, (_, i) => screen.buffer.active.getLine(i)!.translateToString(true));
    expect(text).toContain("left" + " ".repeat(25) + "end");
    expect(text).toContain("next line");
    expect([screen.cols, screen.rows]).toEqual([32, 6]);
    output.dispose();
    screen.dispose();
  });

  const colors = { night: "#000001", ink: "#eeeeee", cursor: "#ffcc00" };
  const print = async (data: string) => {
    const term = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
    await new Promise<void>((done) => term.write(data, done));
    return term;
  };

  it("reads colors, styles and the cursor", async () => {
    const term = await print("\x1b[1;31mred\x1b[0m plain \x1b[7minv\x1b[0m");
    const runs = runsOf(term, 0, colors);
    expect(runs.map((r) => r.text)).toEqual(["red", " plain ", "inv", " "]);
    expect(runs[0]).toMatchObject({ bold: true, color: paletteColor(1) });
    expect(runs[2]).toMatchObject({ color: colors.night, background: colors.ink });
    expect(runs[3]).toMatchObject({ background: colors.cursor });
  });

  it("drops the empty end of a line, and keeps wide characters whole", async () => {
    const term = await print("日本\r\n");
    expect(runsOf(term, 0, colors).map((r) => r.text)).toEqual(["日本"]);
    expect(runsOf(term, 2, colors)).toEqual([]);
  });

  it("knows the 256 colors", () => {
    expect([16, 196, 231, 232, 255].map(paletteColor)).toEqual(["#000000", "#ff0000", "#ffffff", "#080808", "#eeeeee"]);
  });
});

describe("events that come in a burst", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("are handed over together, without those dropped meanwhile", () => {
    const seen: number[][] = [];
    const batch = batcher<number>((items) => seen.push(items), 60);
    for (const n of [1, 2, 3]) batch.push(n);
    batch.drop((n) => n === 2);
    vi.advanceTimersByTime(60);
    batch.push(4);
    vi.advanceTimersByTime(60);
    expect(seen).toEqual([[1, 3], [4]]);
  });
});

describe("the iPhone build", () => {
  it("points at an icon that is actually on disk", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    expect(existsSync(join(root, "../desktop/public/icons/maskable-512.png"))).toBe(true);
  });

  it("can load the terminal package Metro is pointed at", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    expect(existsSync(join(root, "node_modules/@xterm/headless/lib-headless/xterm-headless.js"))).toBe(true);
  });
});

describe("the translations", () => {
  const leaves = (value: unknown, path = ""): string[] => (value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`)) : [path]);
  const texts = (value: unknown): string[] => (typeof value === "string" ? [value] : typeof value === "function" ? [String(value("x"))] : Object.values(value as object).flatMap(texts));

  it.each(Object.entries({ en, fr, de, es } satisfies Record<string, MobileMessages>))("say everything in %s, without long dashes", (_, messages) => {
    expect(leaves(messages)).toEqual(leaves(en));
    for (const text of texts(messages)) {
      expect(text.trim()).not.toBe("");
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
