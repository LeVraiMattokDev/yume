import { ARTIFACT_WRITES, type MessagePart } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { de } from "../i18n/de.ts";
import { en } from "../i18n/en.ts";
import { es } from "../i18n/es.ts";
import { fr } from "../i18n/fr.ts";
import type { Messages } from "../i18n/index.ts";
import { groupParts, mcpInputOf, placeOf, purposeOf, sameGroup, stretchesOf, summarize, workSentence, type ApprovalPart, type Step, type ToolPart } from "./work.ts";

let calls = 0;
const tool = (title: string, category: ToolPart["category"], patch: Partial<ToolPart> = {}): ToolPart => ({ kind: "tool", toolId: `t${++calls}`, name: "tool", title, category, status: "done", ...patch });
const run = (command: string, patch: Partial<ToolPart> = {}) => tool(`Run · ${command}`, "command", { input: { command }, ...patch });
const asked = (title: string, status: ApprovalPart["status"], input: unknown = {}, toolName = "Bash"): ApprovalPart => ({ kind: "approval", requestId: `r${++calls}`, toolName, title, input, status });
const about = (toolId: string, question: ApprovalPart): ApprovalPart => ({ ...question, toolId });
const text = (words: string): MessagePart => ({ kind: "text", text: words });
const thought = (words: string): MessagePart => ({ kind: "reasoning", text: words });

/** Blocks of work as the titles of their steps, with the answer of the user; the rest as its kind. */
const shape = (parts: MessagePart[], streaming = false) =>
  groupParts(parts, streaming).map((group) =>
    group.kind === "single" ? group.part.kind : group.steps.map(({ part, answer }) => ("title" in part ? part.title : part.kind) + (answer ? ` (${answer})` : "")),
  );

describe("mcpInputOf", () => {
  it("shows everything an MCP tool is asked, and leaves the commands to the terminal", () => {
    const input = { threadId: "thr_1", mode: "full-access", command: "ls" };
    expect(JSON.parse(mcpInputOf({ title: "MCP · yume · update_thread", input })!)).toEqual(input);
    expect(mcpInputOf({ title: "Run · ls", input: { command: "ls" } })).toBeNull();
    expect(mcpInputOf({ title: "MCP · yume · list_threads" })).toBeNull();
  });
});

describe("purposeOf", () => {
  it("says what a command is for, when the agent does", () => {
    expect(purposeOf({ title: "Run · npm test", input: { command: "npm test", description: "Run the tests" } })).toBe("Run the tests");
    expect(purposeOf({ title: "Run · npm test", input: { command: "npm test", reason: "Open a port?" } })).toBe("Open a port?");
    expect(purposeOf({ title: "Run · npm test", input: { command: "npm test" } })).toBeUndefined();
    expect(purposeOf({ title: "Subagent · Find it", input: { description: "Find it", prompt: "Look for it" } })).toBeUndefined();
    expect(purposeOf({ title: "MCP · jobs · add", input: { command: "ls", description: "List" } })).toBeUndefined();
  });
});

describe("groupParts", () => {
  it("gathers thinking and calls between two texts", () => {
    expect(shape([thought("Hm."), tool("Read · a.ts", "read"), text("\n"), run("ls"), text("Done."), thought(" "), run("pwd")])).toEqual([["reasoning", "Read · a.ts", "Run · ls"], "text", ["Run · pwd"]]);
  });

  it("makes an answered question a word on its call, wherever the agent put it", () => {
    const parts = [run("ls"), asked("Run · ls", "allowed"), asked("Edit · a.ts", "denied"), tool("Edit · a.ts", "edit", { status: "error" })];
    expect(shape(parts)).toEqual([["Run · ls (allowed)", "Edit · a.ts (denied)"]]);
  });

  it("knows a call under another title by its command or its id", () => {
    const edit = tool("Edit · a.ts", "edit", { toolId: "item_1" });
    const parts = [run("npm test"), asked("Bash · npm test", "allowed", { command: "npm test" }), edit, about("item_1", asked("Edit · a.ts (outside the sandbox)", "allowed"))];
    expect(shape(parts)).toEqual([["Run · npm test (allowed)", "Edit · a.ts (allowed)"]]);
  });

  it("gives each of two like calls its own answer", () => {
    expect(shape([run("npm test"), asked("Run · npm test", "allowed"), run("npm test"), asked("Run · npm test", "denied")])).toEqual([["Run · npm test (allowed)", "Run · npm test (denied)"]]);
  });

  it("trusts the id and the whole command over a title", () => {
    const edits = ["a", "b"].map((toolId) => tool("Edit · a.ts", "edit", { toolId }));
    expect(shape([...edits, about("a", asked("Edit · a.ts", "denied"))])).toEqual([["Edit · a.ts (denied)", "Edit · a.ts"]]);
    expect(shape([...edits, about("c", asked("Edit · a.ts", "denied"))])).toEqual([["Edit · a.ts", "Edit · a.ts", "Edit · a.ts (denied)"]]);
    const cut = (command: string) => ({ title: "Run · npm run build…", input: { command } });
    const parts = [run("", cut("npm run build:app")), run("", cut("npm run build:docs")), asked("Run · npm run build…", "denied", { command: "npm run build:app" })];
    expect(shape(parts)).toEqual([["Run · npm run build… (denied)", "Run · npm run build…"]]);
  });

  it("leaves the open question alone, with the call it is about", () => {
    const call = tool("Edit · a.ts", "edit", { toolId: "item_1", status: "running", diff: "@@ -1 +1 @@\n-old\n+new\n" });
    const groups = groupParts([run("ls"), call, about("item_1", asked("Edit · a.ts", "pending"))], true);
    expect(groups.map((g) => g.kind)).toEqual(["work", "single"]);
    expect(groups[1]).toMatchObject({ part: { kind: "approval" }, about: call });
  });

  it("starts a block at the same place before and after the answer", () => {
    const starts = (status: ApprovalPart["status"]) =>
      groupParts([text("Hi."), run("ls", { toolId: "x" }), run("pwd"), about("x", asked("Run · ls", status))], true).flatMap((g) => (g.kind === "work" ? [g.start] : []));
    expect([starts("pending"), starts("allowed")]).toEqual([[1], [1]]);
  });

  it("keeps an answer whose call never came", () => {
    expect(shape([asked("Move · a.ts", "expired"), text("Stopped.")])).toEqual([["Move · a.ts (expired)"], "text"]);
  });

  it("keeps the questions of a Baku as cards", () => {
    expect(shape([asked("Buy · Pay", "allowed", { kind: "buy", site: "shop.example" }, "baku:buy")])).toEqual(["approval"]);
  });

  it("shows an artifact while it is made, then leaves it to its card", () => {
    const making = (status: ToolPart["status"]) => tool("Artifact · Page", "mcp", { name: ARTIFACT_WRITES.create, status });
    expect(shape([run("ls"), making("running")], true)).toEqual([["Run · ls"], "tool"]);
    expect(shape([run("ls"), making("running")])).toEqual([["Run · ls"]]);
    expect(shape([run("ls"), making("done"), run("pwd")])).toEqual([["Run · ls", "Run · pwd"]]);
    expect(shape([making("error")])).toEqual([["Artifact · Page"]]);
  });
});

describe("stretchesOf", () => {
  it("cuts a long reply at the same places while it grows", () => {
    const parts = Array.from({ length: 450 }, (_, i) => (i % 3 ? run(`step ${i}`) : text(`Word ${i}.`)));
    const [before, after] = [260, 450].map((length) => stretchesOf(groupParts(parts.slice(0, length), true)));
    expect(after!.map((groups) => placeOf(groups[0]!))).toEqual([0, 100, 201, 300, 400]);
    expect(after!.flat()).toEqual(groupParts(parts, true));
    expect(before!.slice(0, 2)).toEqual(after!.slice(0, 2));
  });
});

describe("sameGroup", () => {
  const call = run("ls", { toolId: "x" });
  const first = (...parts: MessagePart[]) => groupParts(parts, true)[0]!;

  it("knows a group that was made again", () => {
    expect(sameGroup(first(call), first(call, text("Done.")))).toBe(true);
    const words = text("Hi.");
    expect(sameGroup(first(words), first(words, call))).toBe(true);
  });

  it("sees a step, a result, an answer or words that came", () => {
    expect(sameGroup(first(call), first(call, run("pwd")))).toBe(false);
    expect(sameGroup(first(call), first({ ...call, output: "a.ts" }))).toBe(false);
    expect(sameGroup(first(call), first(call, about("x", asked("Run · ls", "allowed"))))).toBe(false);
    expect(sameGroup(first(text("Hi")), first(text("Hi.")))).toBe(false);
  });
});

describe("summarize and workSentence", () => {
  const steps = (...parts: (MessagePart | Step)[]) => parts.map((p) => ("part" in p ? p : { part: p }) as Step);
  const said = (of: Step[], t: Messages = en) => workSentence(of, summarize(of), t);

  it("says what was done in the order it was", () => {
    const work = steps(thought("Hm."), tool("Search · TODO", "search"), tool("Read · a.ts", "read"), tool("Read · b.ts", "read"), tool("Read · a.ts", "read"), run("npm test"));
    expect(said(work)).toBe("Searched once, read 2 files, ran 1 command");
    expect(said(work, fr)).toBe("1 recherche, 2 fichiers lus, 1 commande lancée");
    expect(said(work, de)).toBe("1 Suche, 2 Dateien gelesen, 1 Befehl ausgeführt");
    expect(said(work, es)).toBe("1 búsqueda, 2 archivos leídos, 1 comando ejecutado");
  });

  it("counts each file of a call, and the lines of every change", () => {
    const diff = "--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,2 @@\n-old\n+new\n+newer\n";
    const both = tool("Edit · a.ts, b.ts", "edit", { input: { changes: [{ path: "a.ts" }, { path: "b.ts", kind: "update" }, { path: "gone.ts", kind: "delete" }] }, diff });
    const summary = summarize(steps(both, tool("Write · b, or not.md", "edit", { diff }), tool("Delete · c.ts", "edit")));
    expect(summary).toEqual({ deeds: [["edited", 3], ["deleted", 2]], additions: 4, deletions: 2, failed: 0, warned: 0 });
  });

  it("tells a command from what Codex says it does, and a guide from a file", () => {
    expect(said(steps(tool("Run · cat a.ts", "read"), tool("Run · rg TODO", "search")))).toBe("Ran 2 commands");
    expect(said(steps(tool("Design guide · color", "read"), tool("MCP · notes · add", "mcp")))).toBe("Used 2 tools");
  });

  it("does not claim what failed or was refused", () => {
    const failed = steps(run("npm test", { status: "error" }), tool("Read · gone.ts", "read", { status: "error" }), { part: run("rm -r x", { status: "error" }), answer: "denied" });
    expect(said(failed)).toBe("Ran 1 command");
    expect(summarize(failed).failed).toBe(3);
    expect(said(steps(tool("Read · a", "read", { status: "error" }), tool("Read · b", "read", { status: "error" })))).toBe("2 steps");
    expect(summarize(steps({ part: tool("Edit · a.ts", "edit", { diff: "@@ -1 +1 @@\n-a\n+b\n" }), answer: "denied" }))).toEqual({ deeds: [], additions: 0, deletions: 0, failed: 0, warned: 0 });
  });

  it("counts a warning apart from a failure, and as work done", () => {
    const copied = steps(run("copy", { warning: true }), run("install"));
    expect(said(copied)).toBe("Ran 2 commands");
    expect(summarize(copied)).toMatchObject({ failed: 0, warned: 1 });
  });

  it("names thinking alone", () => {
    expect(said(steps(thought("Hm.")))).toBe("Thought");
  });
});
