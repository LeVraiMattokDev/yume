import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { runAcpTurn } from "../src/providers/acp.ts";
import { AntigravityProvider } from "../src/providers/antigravity.ts";
import { ClaudeCodeProvider } from "../src/providers/claude-code.ts";
import type { CliProvider, Invocation } from "../src/providers/cli-provider.ts";
import { runCodexAppServerTurn } from "../src/providers/codex-app-server.ts";
import { CodexProvider } from "../src/providers/codex.ts";
import { CursorProvider } from "../src/providers/cursor.ts";
import { GeminiProvider } from "../src/providers/gemini.ts";
import { withContext, type ProviderEvent, type TurnContext } from "../src/providers/types.ts";

const NOTE = "<yume_note>\nUse every agent.\n</yume_note>";
const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

describe("the note reaches the agent through every adapter", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-note-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const context = (patch: Partial<TurnContext> = {}): TurnContext => ({
    threadId: "thr",
    turnId: "turn",
    cwd: dir,
    scratchDir: dir,
    prompt: "List the files",
    model: null,
    mode: "auto-accept-edits",
    effort: null,
    sessionId: null,
    mcpServers: [],
    attachments: [],
    yumeMcp: { url: "http://127.0.0.1:1/mcp", token: "t", approvalTool: "x", headers: {} },
    instructions: NOTE,
    // As the TurnRunner does for a new session.
    note: (fresh, carried) => (fresh && carried ? null : `${NOTE}\n\n`),
    requestApproval: async () => "allow",
    signal: new AbortController().signal,
    emit: () => {},
    ...patch,
  });

  const textOf = async (run: (emit: (e: ProviderEvent) => void) => Promise<void>) => {
    let text = "";
    await run((e) => void (e.type === "text.delta" && (text += e.text)));
    return text;
  };

  type Internals = { buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation };
  const inside = (provider: object) => provider as unknown as Internals;

  it("goes before the message, never before a slash command", () => {
    expect(withContext(context(), true, false)).toBe(`${NOTE}\n\nList the files`);
    const note = vi.fn(() => "x");
    expect(withContext(context({ prompt: "/compact", note }), true, false)).toBe("/compact");
    expect(note).not.toHaveBeenCalled();
    const shared = { text: "<previous_conversation/>\nNew message:\n", tail: "", part: { kind: "context" as const, agents: [], messages: 1 } as never };
    expect(withContext(context({ context: () => shared }), true, false)).toBe(`${NOTE}\n\n${shared.text}List the files`);
  });

  /** Stands for a CLI: keeps what it was started with, for the test to read. Knows no option, so no ACP. */
  const fakeCli = (name: string) => {
    const command = join(dir, name);
    const log = `${command}.log`;
    writeFileSync(
      command,
      `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("--version")) process.exit(0);
let stdin = "";
process.stdin.on("data", (chunk) => (stdin += chunk));
process.stdin.on("end", () => require("node:fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args, stdin })));
`,
      { mode: 0o755 },
    );
    return { command, read: () => JSON.parse(readFileSync(log, "utf8")) as { args: string[]; stdin: string } };
  };

  /** A whole turn of the adapter, its own process included. */
  const turn = async (provider: CliProvider, patch: Partial<TurnContext> = {}) => {
    const cli = fakeCli(`${provider.descriptor.id}-${patch.sessionId ? "resumed" : "new"}`);
    provider.descriptor.command = cli.command;
    await provider.runTurn(context(patch));
    return cli.read();
  };

  it.skipIf(process.platform === "win32")("Claude Code: appended to the system prompt of its process, not to the message", async () => {
    const { args, stdin } = await turn(new ClaudeCodeProvider("pipe"));
    const appended = args[args.indexOf("--append-system-prompt") + 1]!;
    expect(appended).toBe(NOTE);
    expect(stdin).toContain("List the files");
    expect(stdin).not.toContain("yume_note");
    expect(inside(new ClaudeCodeProvider("pipe")).buildInvocation(context({ instructions: null }), false).args).not.toContain("--append-system-prompt");
  });

  it("Claude Code: flattens newlines in --append-system-prompt on Windows", () => {
    const actual = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    try {
      const { args } = inside(new ClaudeCodeProvider("pipe")).buildInvocation(context(), false);
      const appended = args[args.indexOf("--append-system-prompt") + 1]!;
      expect(appended).not.toContain("\n");
      expect(appended).toBe(NOTE.replace(/\n/g, " "));
    } finally {
      Object.defineProperty(process, "platform", actual);
    }
  });

  it.skipIf(process.platform === "win32").each([
    ["Codex headless", () => new CodexProvider("pipe")],
    ["Gemini CLI headless", () => new GeminiProvider("pipe")],
    ["Cursor Agent headless", () => new CursorProvider("pipe")],
    ["Antigravity headless", () => new AntigravityProvider("pipe")],
  ])("%s: its process gets it with the message", async (_name, make) => {
    const { args, stdin } = await turn(make());
    // Antigravity takes its prompt on stdin as JSON, Cursor as an argument, the others on stdin as it is.
    const prompt = stdin.startsWith("{") ? (JSON.parse(stdin) as { message: { content: string } }).message.content : stdin || args.join("\n");
    expect(prompt).toContain(`${NOTE}\n\nList the files`);
  });

  const codex = (patch: Partial<TurnContext>, env?: Record<string, string>) =>
    textOf((emit) => runCodexAppServerTurn(context({ ...patch, emit }), { launch: { command: process.execPath, args: [fixture("fake-codex-app-server.mjs")], env }, clientVersion: "test" }));

  it("Codex app-server: developer instructions, after the user's own", async () => {
    const text = await codex({});
    expect(text).toContain(`developer=[Be brief.\n\n${NOTE}]`);
    expect(text).not.toContain("input=[");
  });

  it("Codex app-server: falls back to the message when config/read fails, without overwriting developer_instructions", async () => {
    const note = vi.fn((fresh: boolean, carried: boolean) => (fresh && carried ? null : `${NOTE}\n\n`));
    const text = await codex({ note }, { FAKE_CODEX_NO_CONFIG: "1" });
    expect(note).toHaveBeenCalledWith(true, false);
    expect(text).not.toContain("developer=[");
    expect(text).toContain(`input=[${NOTE}\n\nList the files]`);
  });

  it("Codex app-server: a resumed thread also gets a changed note with the message", async () => {
    const text = await codex({ sessionId: "thr-known" });
    expect(text).toContain(`input=[${NOTE}\n\nList the files]`);
  });

  it("Codex app-server: a thread that cannot be resumed is started with it", async () => {
    const note = vi.fn((fresh: boolean, carried: boolean) => (fresh && carried ? null : `${NOTE}\n\n`));
    const text = await codex({ sessionId: "thr-gone", note });
    expect(note).toHaveBeenCalledWith(true, true);
    expect(text).toContain(`developer=[Be brief.\n\n${NOTE}]`);
    expect(text).not.toContain("input=[");
  });

  const acp = (patch: Partial<TurnContext>, env?: Record<string, string>) =>
    textOf((emit) => runAcpTurn(context({ ...patch, emit }), { launch: { command: process.execPath, args: [fixture("fake-acp-agent.mjs")], env }, loginHint: "sign in", clientVersion: "test" }));
  /** As the TurnRunner does for a session that already has the note. */
  const onlyWhenNew = (fresh: boolean) => (fresh ? `${NOTE}\n\n` : null);

  it("ACP agents (Gemini, Cursor, Antigravity, Mistral Vibe): with the message", async () => {
    const reached = vi.fn();
    expect(await acp({ yumeTools: reached })).toContain("text=<yume_note>");
    expect(reached).toHaveBeenCalledWith(true);
  });

  it("ACP: a session that cannot be resumed gets it again", async () => {
    const note = vi.fn(onlyWhenNew);
    expect(await acp({ sessionId: "sess-gone", note })).toContain("text=<yume_note>");
    expect(note).toHaveBeenCalledWith(true, false);
  });

  it("ACP: an agent that cannot reach Yume's tools over HTTP gets none", async () => {
    const reached = vi.fn();
    const note = vi.fn(() => `${NOTE}\n\n`);
    const text = await acp({ note, yumeTools: reached }, { FAKE_ACP_NO_HTTP: "1" });
    expect(text).toContain("mcp= ");
    expect(text).toContain("text=List the files");
    expect(note).not.toHaveBeenCalled();
    expect(reached).toHaveBeenCalledWith(false);
  });
});
