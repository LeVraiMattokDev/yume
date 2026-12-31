import { afterEach, expect, it, vi } from "vitest";
import { TerminalManager } from "../src/terminal.ts";
import { EventBus } from "../src/turns.ts";

afterEach(() => vi.unstubAllEnvs());

it("rejects terminal opens waiting for the backend or a thread operation at shutdown", async () => {
  vi.stubEnv("YUME_SHELL", process.execPath);
  const terminals = new TerminalManager(new EventBus(), { disablePty: true });
  const open = (slot: number) => terminals.open("thread", process.cwd(), 80, 24, slot);
  try {
    await open(1);
    // open yields to the backend loader even with the pipe fallback.
    const loading = open(2);
    const queued = Promise.resolve().then(() => open(3));
    terminals.closeAll();
    const results = await Promise.allSettled([loading, queued, open(4)]);
    expect(terminals.list("thread")).toEqual([]);
    for (const result of results) expect(result).toMatchObject({ status: "rejected", reason: { code: "conflict" } });
  } finally {
    terminals.closeAll();
  }
});
