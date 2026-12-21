import { describe, expect, it } from "vitest";
import { contextView } from "./context.ts";

describe("contextView", () => {
  it("measures against the point where the agent compacts, not the whole window", () => {
    const v = contextView({ usedTokens: 183_500, windowTokens: 1_000_000, compactAt: 367_000 });
    expect(v.fraction).toBe(0.5);
    expect(v.limit).toBe(367_000);
    expect(v.parts).toEqual([{ id: "conversation", tokens: 183_500 }]);
  });

  it("groups the agent's categories and gives the rest to the conversation", () => {
    const v = contextView({
      usedTokens: 60_000,
      windowTokens: 200_000,
      fixed: [
        { id: "system_prompt", tokens: 4_000 },
        { id: "mcp_instructions", tokens: 1_000 },
        { id: "system_tools", tokens: 12_000 },
        { id: "mcp_tools", tokens: 3_000 },
        { id: "memory_files", tokens: 2_000 },
        { id: "skills", tokens: 8_000 },
      ],
    });
    expect(v.parts).toEqual([
      { id: "conversation", tokens: 30_000 },
      { id: "tools", tokens: 15_000 },
      { id: "system", tokens: 5_000 },
      { id: "memory", tokens: 2_000 },
      { id: "skills", tokens: 8_000 },
    ]);
  });

  it("gives no percentage without a window, and never more than a full one", () => {
    expect(contextView({ usedTokens: 10, windowTokens: null }).fraction).toBeNull();
    expect(contextView({ usedTokens: 300, windowTokens: 200 }).fraction).toBe(1);
  });
});
