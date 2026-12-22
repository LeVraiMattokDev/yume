import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Artifact, DaemonEvent } from "@yume/protocol";

const app = vi.hoisted(() => ({
  emit: (_: DaemonEvent) => {},
  saved: [] as Artifact[],
  state: { activeThreadId: "thr_1", tool: "files", panels: { tools: false, terminal: false } },
}));

vi.mock("./store.ts", () => ({
  call: async () => app.saved,
  getState: () => app.state,
  onDaemonEvent: (fn: typeof app.emit) => void (app.emit = fn),
  openScreen: () => {},
  openTool: (tool: string) => {
    app.state.tool = tool;
    app.state.panels.tools = true;
  },
  selectThread: async (id: string) => void (app.state.activeThreadId = id),
  useApp: () => undefined,
}));

const artifact = (id: string, more: Partial<Artifact> = {}): Artifact => ({
  id,
  threadId: "thr_1",
  title: id,
  kind: "html",
  language: null,
  template: null,
  version: 1,
  createdAt: 1,
  updatedAt: 1,
  ...more,
});

let state: typeof import("./artifacts.ts");
const made = (a: Artifact) => app.emit({ type: "artifact.updated", artifact: a });
const shown = () => (app.state.panels.tools && app.state.tool === "artifacts" ? state.getArtifacts().shown[app.state.activeThreadId] : undefined);

beforeEach(async () => {
  vi.stubGlobal("window", { innerWidth: 1440 });
  app.state = { activeThreadId: "thr_1", tool: "files", panels: { tools: false, terminal: false } };
  app.saved = [artifact("art_old", { threadId: "thr_2" })];
  vi.resetModules();
  state = await import("./artifacts.ts");
  await state.loadArtifacts();
});

describe("an artifact just made", () => {
  it("opens the panel, and the next one takes its place", () => {
    made(artifact("art_1"));
    expect(shown()).toEqual({ artifactId: "art_1", version: null });
    made(artifact("art_2"));
    expect(shown()).toEqual({ artifactId: "art_2", version: null });
  });

  it("leaves the panel closed for another thread, a new version, or a narrow window", () => {
    made(artifact("art_1", { threadId: "thr_3" }));
    made(artifact("art_old", { threadId: "thr_2", version: 2 }));
    vi.stubGlobal("window", { innerWidth: 900 });
    made(artifact("art_2"));
    expect(app.state.panels.tools).toBe(false);
  });

  it("does not take the place of an older version chosen by the user", () => {
    made(artifact("art_1", { version: 1 }));
    made(artifact("art_1", { version: 2 }));
    state.showArtifact("thr_1", "art_1", 1);
    made(artifact("art_2"));
    made(artifact("art_1", { version: 3 }));
    expect(shown()).toEqual({ artifactId: "art_1", version: 1 });
  });
});

it("keeps the latest change first, and drops those of a deleted thread", () => {
  const ids = () => state.getArtifacts().artifacts?.map((a) => a.id);
  made(artifact("art_1", { updatedAt: 5 }));
  made(artifact("art_old", { threadId: "thr_2", updatedAt: 9, version: 2 }));
  expect(ids()).toEqual(["art_old", "art_1"]);
  app.emit({ type: "thread.deleted", threadId: "thr_2", projectId: "prj_1" });
  expect(ids()).toEqual(["art_1"]);
  app.emit({ type: "artifact.deleted", artifactId: "art_1", threadId: "thr_1" });
  expect(ids()).toEqual([]);
});

it("opens the thread that made it", () => {
  state.showArtifact("thr_2", "art_old");
  expect(app.state.activeThreadId).toBe("thr_2");
  expect(shown()).toEqual({ artifactId: "art_old", version: null });
});
