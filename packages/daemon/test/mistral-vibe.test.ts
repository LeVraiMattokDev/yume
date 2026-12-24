import { chmodSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MistralVibeProvider } from "../src/providers/mistral-vibe.ts";
import type { ProviderEvent, TurnContext } from "../src/providers/types.ts";

describe("Mistral Vibe CLI subscription provider", () => {
  let dir: string;
  let state: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-vibe-"));
    state = join(dir, "auth-state");
    writeFileSync(state, "cli_oidc");
    const shim = join(dir, process.platform === "win32" ? "vibe-acp.cmd" : "vibe-acp");
    const fake = new URL("./fixtures/fake-vibe-acp.mjs", import.meta.url);
    if (process.platform === "win32") {
      copyFileSync(fake, join(dir, "fake-vibe.mjs"));
      writeFileSync(shim, '@"%~dp0\\fake-vibe.mjs" %*\r\n');
    } else {
      copyFileSync(fake, shim);
      chmodSync(shim, 0o755);
    }
    vi.stubEnv("YUME_VIBE_ACP_BIN", shim);
    vi.stubEnv("YUME_NO_ACP", "");
    vi.stubEnv("TEST_VIBE_STATE", state);
    vi.stubEnv("MISTRAL_API_KEY", "inherited-key");
    vi.stubEnv("VIBE_AUTH_MECHANISM", "api_key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  function turn(overrides: Partial<TurnContext> = {}) {
    const events: ProviderEvent[] = [];
    const requestApproval = vi.fn(async () => "allow" as const);
    const ctx: TurnContext = {
      threadId: "thread", turnId: "turn", cwd: dir, scratchDir: dir,
      prompt: "Hello", model: "mistral-test", effort: "high", mode: "approval-required", sessionId: null,
      mcpServers: [], attachments: [],
      yumeMcp: { url: "http://127.0.0.1:1/mcp", token: "fake", headers: {}, approvalTool: "fake" },
      emit: (event) => events.push(event), requestApproval, signal: new AbortController().signal,
      ...overrides,
    };
    return { events, requestApproval, run: () => new MistralVibeProvider().runTurn(ctx) };
  }

  it("resolves the actual ACP binary and exposes only a subscription as ready", async () => {
    const provider = new MistralVibeProvider();
    expect(await provider.detect()).toEqual({ state: "ready", version: "3.2.9" });
    for (const auth of ["signed_out", "vibe_home_env_file", "process_env", "os_keyring", "auth_not_required"]) {
      writeFileSync(state, auth);
      expect(await provider.detect()).toEqual({ state: "auth-required", loginCommand: "vibe --setup" });
    }
    writeFileSync(state, "unsupported");
    expect(await provider.detect()).toMatchObject({ state: "unavailable" });
    vi.stubEnv("YUME_NO_ACP", "mistral-vibe");
    expect(await provider.detect()).toMatchObject({ state: "unavailable" });
    await expect(turn().run()).rejects.toThrow("YUME_NO_ACP");
    vi.stubEnv("YUME_NO_ACP", "");
    vi.stubEnv("YUME_VIBE_ACP_BIN", join(dir, "missing"));
    expect(await new MistralVibeProvider().detect()).toMatchObject({ state: "missing", installHint: expect.stringContaining("mistral-vibe") });
  });

  it("streams text and tools, sets the mode and model, and resumes a flushed session", async () => {
    const first = turn();
    await first.run();
    expect(first.requestApproval).toHaveBeenCalledWith(expect.objectContaining({ toolId: "shell", input: { command: "echo hello" } }));
    expect(first.events).toEqual(expect.arrayContaining([
      { type: "session", sessionId: "vibe-session", model: "mistral-test" },
      { type: "reasoning.delta", text: "Thinking" },
      { type: "text.delta", text: "ask mistral-test high resumed=false Hello" },
      expect.objectContaining({ type: "tool.end", toolId: "shell", isError: false }),
      { type: "usage", usage: { inputTokens: 12, outputTokens: 34, cacheReadTokens: 5 } },
      { type: "models", models: [
        { id: "devstral-small", label: "Devstral Small", efforts: ["low"] },
        { id: "mistral-test", label: "Mistral Test", efforts: ["low", "high"] },
      ] },
    ]));

    const next = turn({ mode: "full-access", sessionId: "vibe-session", model: null, effort: null });
    await next.run();
    expect(next.requestApproval).not.toHaveBeenCalled();
    expect(next.events).toContainEqual({ type: "text.delta", text: "auto-approve mistral-test low resumed=true Hello" });
  });

  it("checks credentials again before a turn and refuses to prompt if Ask mode fails", async () => {
    writeFileSync(state, "os_keyring");
    const signedOut = turn();
    await expect(signedOut.run()).rejects.toThrow("vibe --setup");
    expect(signedOut.events).toEqual([]);

    writeFileSync(state, "cli_oidc");
    vi.stubEnv("TEST_VIBE_REJECT_MODE", "1");
    const rejectedMode = turn();
    await expect(rejectedMode.run()).rejects.toThrow("Mode rejected");
    expect(rejectedMode.requestApproval).not.toHaveBeenCalled();
  });
});
