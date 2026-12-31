import { expect, it, vi } from "vitest";
import { startDaemon, until } from "./fixtures/daemon.ts";

it("discovers and shares live terminals over RPC, isolates their streams and closes them on archive", async () => {
  const daemon = await startDaemon();
  const desktop = await daemon.connect();
  const phone = await daemon.connect();
  vi.stubEnv("YUME_SHELL", process.execPath);
  vi.stubEnv("NODE_REPL_HISTORY", "");
  try {
    const project = await desktop.call("projects.create", { name: "Terminal", path: daemon.dir });
    const { id: threadId } = await desktop.call("threads.create", { projectId: project.id, providerId: "mock" });
    const params = { threadId, cols: 80, rows: 24 };
    const list = () => desktop.call("terminal.list", { threadId });
    await expect(desktop.call("terminal.list", { threadId: "missing" })).rejects.toThrow("Thread not found");
    await expect(desktop.call("terminal.open", { ...params, slot: 5 })).rejects.toThrow("slot");
    expect(await list()).toEqual([]);
    await desktop.call("threads.subscribe", { threadId });
    const [two, legacy, one] = await Promise.all([
      desktop.call("terminal.open", { ...params, slot: 2 }),
      phone.call("terminal.open", params),
      desktop.call("terminal.open", { ...params, slot: 1 }),
    ]);
    expect(legacy).toMatchObject({ slot: 1, terminalId: one.terminalId });
    expect(two.slot).toBe(2);
    expect(two.terminalId).not.toBe(one.terminalId);
    expect(await list()).toEqual([
      { slot: 1, terminalId: one.terminalId, shell: one.shell },
      { slot: 2, terminalId: two.terminalId, shell: two.shell },
    ]);

    const output = (id: string) => desktop.events.map((e) => e.type === "terminal.data" && e.terminalId === id ? e.data : "").join("");
    const exits = () => desktop.events.flatMap((e) => e.type === "terminal.exit" ? [e.terminalId] : []);
    const marker = "secondslot";
    await desktop.call("terminal.resize", { terminalId: two.terminalId, cols: 100, rows: 30 });
    await desktop.call("terminal.input", { terminalId: two.terminalId, data: marker });
    await until("second terminal echo", () => output(two.terminalId).includes(marker), 8000);
    const streaming = desktop.events.filter((e) => e.type === "terminal.data" && e.terminalId === two.terminalId);
    expect(streaming.at(-1)).toMatchObject({ size: { cols: 100, rows: 30 } });
    await phone.call("terminal.resize", { terminalId: two.terminalId, cols: 30, rows: 10 });
    await until("remote size", () => desktop.events.some((e) => e.type === "terminal.data" && e.terminalId === two.terminalId &&
      e.size?.cols === 30 && e.size.rows === 10), 2000);
    expect(output(one.terminalId)).not.toContain(marker);
    const attached = await desktop.call("terminal.open", { ...params, slot: 2, cols: 100, rows: 30 });
    expect(attached.terminalId).toBe(two.terminalId);
    expect(attached.backlog).toContain(marker);
    expect(attached.sizes?.at(-1)).toMatchObject({ cols: 100, rows: 30 });
    await phone.call("terminal.close", { terminalId: one.terminalId });
    await expect(phone.call("terminal.open", { ...params, expectedTerminalId: one.terminalId })).rejects.toThrow("Terminal changed");
    expect((await list()).map((s) => s.slot)).toEqual([2]);
    expect(exits()).toEqual([one.terminalId]);
    await expect(phone.call("terminal.input", { terminalId: one.terminalId, data: "late" })).rejects.toThrow("Terminal closed");
    const replacement = await phone.call("terminal.open", { ...params, expectedTerminalId: null });
    expect(replacement.terminalId).not.toBe(one.terminalId);
    expect(replacement.backlog).not.toContain(marker);
    // Neither a late click nor a simultaneous request for an empty tab may attach or resize it.
    for (const expectedTerminalId of [one.terminalId, two.terminalId, null]) {
      await expect(desktop.call("terminal.open", { ...params, cols: 45, expectedTerminalId })).rejects.toThrow("Terminal changed");
    }
    const shared = await desktop.call("terminal.open", { ...params, expectedTerminalId: replacement.terminalId });
    expect(shared.terminalId).toBe(replacement.terminalId);
    expect(shared.sizes?.every((size) => size.cols === 80)).toBe(true);

    await desktop.call("threads.settle", { threadId, removeWorktree: false });
    expect(await list()).toEqual([]);
    expect(exits()).toEqual([one.terminalId, two.terminalId, replacement.terminalId]);
    await expect(desktop.call("terminal.input", { terminalId: two.terminalId, data: "late" })).rejects.toThrow("Terminal closed");
  } finally {
    vi.unstubAllEnvs();
    desktop.ws.close();
    phone.ws.close();
    await daemon.stop();
  }
}, 20_000);
