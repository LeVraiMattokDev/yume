import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { runAcpTurn } from "../src/providers/acp.ts";
import { AntigravityProvider } from "../src/providers/antigravity.ts";
import { ClaudeCodeProvider } from "../src/providers/claude-code.ts";
import type { Invocation } from "../src/providers/cli-provider.ts";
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

  type Internals = { buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation; runHeadless(ctx: TurnContext): Promise<void> };
  const inside = (provider: object) => provider as unknown as Internals;

  it("goes before the message, never before a slash command", () => {
    expect(withContext(context(), true, false)).toBe(`${NOTE}\n\nList the files`);
    const note = vi.fn(() => "x");
    expect(withContext(context({ prompt: "/compact", note }), true, false)).toBe("/compact");
    expect(note).not.toHaveBeenCalled();
    const shared = { text: "<previous_conversation/>\nNew message:\n", tail: "", part: { kind: "context" as const, agents: [], messages: 1 } as never };
    expect(withContext(context({ context: () => shared }), true, false)).toBe(`${NOTE}\n\n${shared.text}List the files`);
  });

  it("Claude Code: appended to the system prompt, not to the message", () => {
    const { args, stdin } = inside(new ClaudeCodeProvider("pipe")).buildInvocation(context(), false);
    const appended = args[args.indexOf("--append-system-prompt") + 1]!;
    expect(appended.replace(/ /g, "\n")).toBe(NOTE.replace(/ /g, "\n"));
    expect(stdin).not.toContain("yume_note");
    expect(inside(new ClaudeCodeProvider("pipe")).buildInvocation(context({ instructions: null }), false).args).not.toContain("--append-system-prompt");
  });

  const codex = (patch: Partial<TurnContext>) =>
    textOf((emit) => runCodexAppServerTurn(context({ ...patch, emit }), { launch: { command: process.execPath, args: [fixture("fake-codex-app-server.mjs")] }, clientVersion: "test" }));

  it("Codex app-server: developer instructions, after the user's own", async () => {
    const text = await codex({});
    expect(text).toContain(`developer=[Be brief.\n\n${NOTE}]`);
    expect(text).not.toContain("input=[");
  });

  it("Codex app-server: a resumed thread also gets a changed note with the message", async () => {
    const text = await codex({ sessionId: "thr-known" });
    expect(text).toContain(`input=[${NOTE}\n\nList the files]`);
  });

  it.each([
    ["Codex headless", () => new CodexProvider("pipe")],
    ["Gemini CLI headless", () => new GeminiProvider("pipe")],
    ["Cursor Agent headless", () => new CursorProvider("pipe")],
    ["Antigravity headless", () => new AntigravityProvider("pipe")],
  ])("%s: with the message", async (_name, make) => {
    const provider = inside(make());
    let sent = "";
    vi.spyOn(provider, "buildInvocation").mockImplementation((ctx) => {
      sent = ctx.prompt;
      throw new Error("not started");
    });
    await expect(provider.runHeadless(context())).rejects.toThrow("not started");
    expect(sent).toBe(`${NOTE}\n\nList the files`);
  });

  it("ACP agents (Gemini, Cursor, Antigravity, Mistral Vibe): with the message", async () => {
    const text = await textOf((emit) =>
      runAcpTurn(context({ emit }), { launch: { command: process.execPath, args: [fixture("fake-acp-agent.mjs")] }, loginHint: "sign in", clientVersion: "test" }),
    );
    expect(text).toContain("text=<yume_note>");
  });
});
