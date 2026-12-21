import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ClaudeCodeProvider } from "../src/providers/claude-code.ts";
import type { Invocation } from "../src/providers/cli-provider.ts";
import type { TurnContext } from "../src/providers/types.ts";

describe("Claude Code: execution modes", () => {
  const scratchDir = mkdtempSync(join(tmpdir(), "yume-claude-"));
  afterAll(() => rmSync(scratchDir, { recursive: true, force: true }));

  const permissionArgs = (mode: TurnContext["mode"]) => {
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
        mcpServers: [],
        attachments: [],
        yumeMcp: { url: "http://127.0.0.1:1/mcp", token: "t", approvalTool: "mcp__yume__approval_prompt", headers: {} },
        scratchDir,
        requestApproval: async () => "deny",
        signal: new AbortController().signal,
        emit: () => {},
      },
      false,
    );
    const from = args.findIndex((a) => a.includes("permission"));
    return args.slice(from, args.indexOf("--mcp-config"));
  };

  it("sends requests to Yume's approval tool in every mode that gates something", () => {
    const tool = ["--permission-prompt-tool", "mcp__yume__approval_prompt"];
    expect(permissionArgs("approval-required")).toEqual(["--permission-mode", "default", ...tool]);
    expect(permissionArgs("auto-accept-edits")).toEqual(["--permission-mode", "acceptEdits", ...tool]);
    expect(permissionArgs("full-access")).toEqual(["--dangerously-skip-permissions"]);
  });
});
