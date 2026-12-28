import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CLAUDE_FREE_TOOLS } from "../src/mcp/free-tools.ts";
import { ClaudeCodeProvider, ClaudeStreamParser } from "../src/providers/claude-code.ts";
import type { Invocation } from "../src/providers/cli-provider.ts";
import type { TurnContext } from "../src/providers/types.ts";

describe("Claude Code: execution modes", () => {
  const scratchDir = mkdtempSync(join(tmpdir(), "yume-claude-"));
  afterAll(() => rmSync(scratchDir, { recursive: true, force: true }));

  const argsFor = (mode: TurnContext["mode"], confined = false, mcpServers: TurnContext["mcpServers"] = []) => {
    const claude = new ClaudeCodeProvider("pipe") as unknown as { buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation };
    const { args } = claude.buildInvocation(
      {
        threadId: "t",
        turnId: "u",
        cwd: scratchDir,
        prompt: "hi",
        model: null,
        mode,
        effort: null,
        sessionId: null,
        mcpServers,
        attachments: [],
        yumeMcp: { url: "http://127.0.0.1:1/mcp", token: "t", approvalTool: "mcp__yume__approval_prompt", headers: {} },
        scratchDir,
        confined,
        requestApproval: async () => "deny",
        signal: new AbortController().signal,
        emit: () => {},
      },
      false,
    );
    return args;
  };
  const permissionArgs = (mode: TurnContext["mode"]) => {
    const args = argsFor(mode);
    return args.slice(args.findIndex((a) => a.includes("permission")), args.indexOf("--mcp-config"));
  };

  it("sends requests to Yume's approval tool in every mode that gates something", () => {
    const tool = ["--permission-prompt-tool", "mcp__yume__approval_prompt", "--allowedTools", CLAUDE_FREE_TOOLS.join(",")];
    expect(permissionArgs("approval-required")).toEqual(["--permission-mode", "default", ...tool]);
    expect(permissionArgs("auto-accept-edits")).toEqual(["--permission-mode", "acceptEdits", ...tool]);
    expect(permissionArgs("full-access")).toEqual(["--dangerously-skip-permissions"]);
  });

  it("lets Yume answer first when an approval expires after a day, and leaves the user's own servers alone", () => {
    const own = { id: "s", name: "docs", transport: { type: "http" as const, url: "http://127.0.0.1:2/mcp" }, enabled: true, createdAt: 0 };
    const args = argsFor("approval-required", false, [own]);
    const { mcpServers } = JSON.parse(readFileSync(args[args.indexOf("--mcp-config") + 1]!, "utf8"));
    expect(mcpServers.yume.timeout).toBe((24 * 60 + 1) * 60_000);
    expect(mcpServers.docs).not.toHaveProperty("timeout");
  });

  it("announces an artifact while Claude still writes it, and no other call", () => {
    const start = (name: string) => new ClaudeStreamParser().push(JSON.stringify({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", id: "toolu_1", name, input: {} } } }));
    expect(start("mcp__yume__create_artifact")).toMatchObject([{ type: "tool.start", toolId: "toolu_1", category: "mcp" }]);
    expect(start("Bash")).toEqual([]);
  });

  it("gives a Baku no terminal, and keeps the files it takes orders from out of its reach", () => {
    const args = argsFor("auto-accept-edits", true);
    const after = (flag: string) => args[args.indexOf(flag) + 1]!.split(",");
    expect(after("--tools")).not.toContain("Bash");
    expect(after("--disallowedTools")).toEqual(["Edit(CLAUDE.md)", "Edit(CLAUDE.local.md)", "Edit(AGENTS.md)"]);
  });
});
