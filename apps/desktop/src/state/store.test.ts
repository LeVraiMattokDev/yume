import { beforeEach, describe, expect, it, vi } from "vitest";

/** The fake daemon opens when the test says so, like a slow first connection. */
const daemon = vi.hoisted(() => ({ open: null as null | (() => void) }));

vi.mock("../lib/connection.ts", () => ({
  isTauri: () => false,
  resolveConnection: async () => ({ url: "ws://127.0.0.1:7421/ws", token: "t" }),
  saveConnection: () => undefined,
}));

vi.mock("../lib/daemon-client.ts", () => ({
  DaemonClient: class {
    onStatus() {}
    onEvent() {}
    onOpen(fn: () => void) {
      daemon.open = fn;
    }
    connect() {}
    close() {}
    async call(method: string) {
      if (method === "projects.list") return [{ id: "prj_1", name: "Yume", path: "/p", scratch: false, createdAt: 0, updatedAt: 0 }];
      if (method === "settings.get") return null;
      return [];
    }
  },
}));

/** A device with no trace of an earlier run: only the daemon's history decides, once it answers. */
async function startFresh(saved: Record<string, unknown> = {}) {
  const data = new Map<string, string>(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  vi.resetModules();
  const store = await import("./store.ts");
  await store.boot();
  const connect = async () => {
    daemon.open!();
    await vi.waitFor(() => expect(store.getState().projects).toHaveLength(1));
  };
  return { store, connect };
}

beforeEach(() => {
  daemon.open = null;
});

describe("What's new after an update", () => {
  it("shows right away when nothing is in front", async () => {
    const { store, connect } = await startFresh();
    await connect();
    expect(store.getState().screen).toBe("whatsNew");
    expect(store.getState().whatsNew.length).toBeGreaterThan(0);
  });

  it("waits for the MCP window to close, so Escape never closes both", async () => {
    const { store, connect } = await startFresh();
    store.openMcp();
    await connect();
    expect(store.getState().mcpOpen).toBe(true);
    expect(store.getState().screen).toBeNull();
    store.openMcp(false);
    expect(store.getState().screen).toBe("whatsNew");
  });

  it("keeps waiting when Settings hands over to the MCP window", async () => {
    const { store, connect } = await startFresh();
    store.openScreen("settings");
    await connect();
    expect(store.getState().screen).toBe("settings");
    store.openMcp();
    expect(store.getState()).toMatchObject({ screen: null, mcpOpen: true });
    store.openMcp(false);
    expect(store.getState().screen).toBe("whatsNew");
  });

  it("does not come back once dismissed", async () => {
    const { store, connect } = await startFresh();
    store.openScreen("usage");
    await connect();
    store.openScreen(null);
    expect(store.getState().screen).toBe("whatsNew");
    store.dismissWhatsNew();
    store.openMcp();
    store.openMcp(false);
    expect(store.getState().screen).toBeNull();
  });
});

describe("Tools panel", () => {
  it("reopens on Changes for someone who had the 0.2.2 Git panel open", async () => {
    const { store } = await startFresh({ "yume.panels": { git: true, terminal: true } });
    expect(store.getState().panels).toEqual({ tools: true, terminal: true });
    expect(store.getState().tool).toBe("git");
  });

  it("starts closed on Files on a fresh device", async () => {
    const { store } = await startFresh();
    expect(store.getState().panels).toEqual({ tools: false, terminal: false });
    expect(store.getState().tool).toBe("files");
  });

  it("toggles from the shortcut, switches from the tab bar", async () => {
    const { store } = await startFresh();
    store.openTool("browser");
    expect(store.getState()).toMatchObject({ tool: "browser", panels: { tools: true } });
    store.openTool("git", false);
    expect(store.getState()).toMatchObject({ tool: "git", panels: { tools: true } });
    store.openTool("git", false);
    expect(store.getState().panels.tools).toBe(true);
    store.openTool("git");
    expect(store.getState().panels.tools).toBe(false);
    store.openTool("git");
    expect(store.getState()).toMatchObject({ tool: "git", panels: { tools: true } });
  });
});
