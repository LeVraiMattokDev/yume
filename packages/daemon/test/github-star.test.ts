import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { yumeStar } from "../src/git.ts";
import { resolveCommand, spawnCommand } from "../src/providers/process.ts";

vi.mock("../src/providers/process.ts", () => ({
  childEnv: vi.fn((env) => env),
  resolveCommand: vi.fn(),
  spawnCommand: vi.fn(),
  killTree: vi.fn(),
}));

it("does nothing without gh", async () => {
  expect(await yumeStar("star")).toBe(false);
  expect(spawnCommand).not.toHaveBeenCalled();
});

it.each([
  ["check", "GET", 0],
  ["star", "PUT", 0],
  ["star", "PUT", 1],
] as const)("uses the fixed repository for %s (%s) with exit code %i", async (action, method, code) => {
  vi.mocked(resolveCommand).mockReturnValue("gh");
  const child = new EventEmitter();
  vi.mocked(spawnCommand).mockReturnValue(child as ReturnType<typeof spawnCommand>);
  const result = yumeStar(action);
  child.emit("close", code);
  expect(await result).toBe(code === 0);
  expect(spawnCommand).toHaveBeenLastCalledWith(
    "gh",
    ["api", "--hostname", "github.com", "--silent", "-X", method, "user/starred/LeVraiMattokDev/yume"],
    expect.objectContaining({ env: expect.objectContaining({ GH_PROMPT_DISABLED: "1" }) }),
  );
});
