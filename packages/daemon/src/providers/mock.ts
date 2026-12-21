import type { ProviderAvailability } from "@yume/protocol";
import { playBaku } from "./mock-baku.ts";
import { unifiedDiff } from "./tools.ts";
import { withContext, type ProviderAdapter, type TurnContext } from "./types.ts";

const FIXED = [
  { id: "system_prompt", tokens: 3_800 },
  { id: "system_tools", tokens: 17_200 },
  { id: "memory_files", tokens: 2_100 },
];

/**
 * "Dream" demo provider: simulates an agent that reads, runs a command, proposes an edit
 * and streams its answer. Used for UI development and screenshots, without calling any CLI or touching files.
 * In "approval required" mode, the edit goes through an approval card.
 */
export class MockProvider implements ProviderAdapter {
  readonly descriptor = {
    id: "mock",
    label: "Dream (demo)",
    command: null,
    models: [
      { id: "moon", label: "Moon", hint: "Careful", efforts: ["low", "medium", "high"] },
      { id: "cloud", label: "Cloud", hint: "Fast" },
    ],
    defaultModel: "moon",
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true, compact: true },
  };
  /** Tokens each pretend session holds. */
  private readonly held = new Map<string, number>();

  async detect(): Promise<ProviderAvailability> {
    return { state: "ready", version: "demo" };
  }

  async runTurn(ctx: TurnContext): Promise<void> {
    const speed = ctx.model === "cloud" ? 12 : 34;
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (ctx.signal.aborted) return reject(new DOMException("aborted", "AbortError"));
        const t = setTimeout(resolve, ms);
        ctx.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(t);
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });

    const sessionId = ctx.sessionId ?? `dream-${ctx.threadId}`;
    const base = FIXED.reduce((n, f) => n + f.tokens, 0);
    const hold = (tokens: number) => {
      this.held.set(sessionId, tokens);
      ctx.emit({ type: "window", usedTokens: tokens, windowTokens: 200_000, compactAt: 167_000, fixed: FIXED });
    };
    const held = this.held.get(sessionId) ?? base;

    try {
      ctx.emit({ type: "session", sessionId });
      if (ctx.compact) {
        ctx.emit({ type: "compaction", status: "running" });
        await wait(speed * 120);
        hold(base + 6_400);
        ctx.emit({ type: "compaction", status: "done", beforeTokens: held, afterTokens: base + 6_400 });
        return;
      }
      hold(held + 1_200);
      withContext(ctx, !ctx.sessionId, false);
      if (ctx.confined && ctx.yumeMcp) return await playBaku(ctx, ctx.yumeMcp);
      await wait(250);
      ctx.emit({ type: "reasoning.delta", text: "First, let me look at how the daemon broadcasts events." });
      await wait(200);

      const file = "packages/daemon/src/server.ts";
      ctx.emit({ type: "tool.start", toolId: `${ctx.turnId}-read`, name: "Read", title: `Read · ${file}`, category: "read", input: { file_path: file } });
      await wait(320);
      ctx.emit({ type: "tool.end", toolId: `${ctx.turnId}-read`, output: "(file read, 214 lines)" });
      hold(held + 14_600);

      const cmd = "pnpm --filter @yume/daemon test";
      ctx.emit({ type: "tool.start", toolId: `${ctx.turnId}-cmd`, name: "Bash", title: `Run · ${cmd}`, category: "command", input: { command: cmd } });
      await wait(520);
      ctx.emit({
        type: "tool.end",
        toolId: `${ctx.turnId}-cmd`,
        output: [" ✓ test/parsers.test.ts (14 tests) 38ms", " ✓ test/daemon.test.ts (6 tests) 412ms", "", " Test Files  2 passed (2)", "      Tests  20 passed (20)"].join("\n"),
      });

      const target = "packages/daemon/src/turns.ts";
      const before = 'ctx.emit({ type: "text.delta", text });\n';
      const after = 'ctx.emit({ type: "text.delta", text });\nbus.publish({ type: "git.changed", threadId });\n';
      const diff = unifiedDiff(target, before, after);
      const allowed =
        ctx.mode !== "approval-required" ||
        (await ctx.requestApproval({ toolName: "Edit", title: `Edit ${target}`, input: { file_path: target, diff } })) === "allow";
      const editId = `${ctx.turnId}-edit`;
      ctx.emit({ type: "tool.start", toolId: editId, name: "Edit", title: `Edit · ${target}`, category: "edit", input: { file_path: target }, diff });
      await wait(260);
      ctx.emit({ type: "tool.end", toolId: editId, output: allowed ? "Edit applied (simulated)" : "Denied by the user", isError: !allowed });

      for (const chunk of chunkify(reply(ctx.prompt, allowed))) {
        ctx.emit({ type: "text.delta", text: chunk });
        await wait(speed + Math.random() * speed);
      }
      hold(held + 31_800);
      ctx.emit({ type: "usage", usage: { inputTokens: 812, outputTokens: 164, durationMs: 2400 } });
    } catch (err) {
      if (ctx.signal.aborted) return;
      throw err;
    }
  }
}

function reply(prompt: string, allowed: boolean): string {
  const topic = prompt.trim().split(/\s+/).slice(0, 8).join(" ");
  return [
    `Here is how I would approach "${topic}".`,
    "",
    "1. **Read the existing code**: the daemon already exposes threads over WebSocket.",
    "2. **Isolate the change** in a dedicated module, tested on its own.",
    "3. **Wire the UI** to the `message.delta` event to keep rendering smooth.",
    "",
    "```ts",
    'socket.on("message.delta", (e) => appendToMessage(e.messageId, e.text));',
    "```",
    "",
    allowed ? "The change is in place and the tests pass." : "I didn't change anything: tell me if you'd prefer another approach.",
  ].join("\n");
}

function* chunkify(text: string) {
  const tokens = text.match(/\s*\S+|\s+/g) ?? [text];
  for (let i = 0; i < tokens.length; i += 2) yield tokens.slice(i, i + 2).join("");
}
