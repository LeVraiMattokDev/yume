import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderAvailability } from "@yume/protocol";
import { ProviderRegistry } from "../src/providers/registry.ts";

const READY: ProviderAvailability = { state: "ready" };
const SIGNED_OUT: ProviderAvailability = { state: "auth-required", loginCommand: "agent login" };

/** An agent that answers when the test says so. */
function agent(id: string, checkEveryMs?: number) {
  const asked: { answer: (a: ProviderAvailability) => void; fail: (err: Error) => void }[] = [];
  const adapter = {
    descriptor: { id, label: id, command: id, models: [], defaultModel: null, capabilities: { resume: false, mcp: false, interactiveApproval: false, images: false } },
    checkEveryMs,
    detect: () => new Promise<ProviderAvailability>((answer, fail) => void asked.push({ answer, fail })),
    runTurn: async () => {},
  };
  return { adapter, asked };
}

describe("detecting the agents", () => {
  let registry: ProviderRegistry;
  let changes: number;
  const states = async (patienceMs?: number) => (await registry.list(patienceMs)).map((p) => p.availability.state);
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    registry = new ProviderRegistry();
    changes = 0;
    registry.onChange = () => (changes += 1);
  });
  afterEach(() => void vi.useRealTimers());

  it("lists a slow one as being checked, then says it is known", async () => {
    const [quick, slow] = [agent("quick"), agent("slow")];
    for (const { adapter } of [quick, slow]) registry.register(adapter);
    const first = states(20);
    quick.asked[0]!.answer(READY);
    expect(await first).toEqual(["ready", "checking"]);
    expect(changes).toBe(0);

    slow.asked[0]!.answer(SIGNED_OUT);
    await vi.waitFor(() => expect(changes).toBe(1));
    expect(await states()).toEqual(["ready", "auth-required"]);
    expect([quick, slow].map((a) => a.asked.length)).toEqual([1, 1]);
  });

  it("does not wait for one that has to start, unless asked to", async () => {
    const [quick, heavy] = [agent("quick"), agent("heavy", 600_000)];
    for (const { adapter } of [quick, heavy]) registry.register(adapter);
    const first = states();
    const patient = states(1000);
    quick.asked[0]!.answer(READY);
    expect(await first).toEqual(["ready", "checking"]);
    heavy.asked[0]!.answer(READY);
    expect(await patient).toEqual(["ready", "ready"]);
  });

  it("keeps the last answer while it asks again, each at its own pace", async () => {
    const [usual, costly] = [agent("usual"), agent("costly", 600_000)];
    for (const { adapter } of [usual, costly]) registry.register(adapter);
    const first = states(1000);
    for (const { asked } of [usual, costly]) asked[0]!.answer(READY);
    await first;

    later(60_000);
    expect(await states()).toEqual(["ready", "ready"]);
    expect([usual, costly].map((a) => a.asked.length)).toEqual([2, 1]);
    usual.asked[1]!.answer(SIGNED_OUT);
    await vi.waitFor(() => expect(changes).toBe(1));
    expect(await states()).toEqual(["auth-required", "ready"]);
  });

  it("asks everyone again on request, and drops an answer from before", async () => {
    const [fixed, fine] = [agent("fixed"), agent("fine", 600_000)];
    for (const { adapter } of [fixed, fine]) registry.register(adapter);
    const first = states(1000);
    fixed.asked[0]!.answer(SIGNED_OUT);
    fine.asked[0]!.answer(READY);
    expect(await first).toEqual(["auth-required", "ready"]);

    later(60_000);
    await states();
    registry.invalidate();
    const again = states(1000);
    fine.asked[1]!.answer(READY);
    fixed.asked[1]!.answer(SIGNED_OUT);
    fixed.asked[2]!.answer(READY);
    expect(await again).toEqual(["ready", "ready"]);
    expect(changes).toBe(1);
  });

  it("lists an agent whose check fails, with the reason", async () => {
    const broken = agent("broken");
    registry.register(broken.adapter);
    const first = registry.list();
    broken.asked[0]!.fail(new Error("Access denied"));
    expect((await first)[0]!.availability).toEqual({ state: "unavailable", reason: "Access denied" });
  });
});
