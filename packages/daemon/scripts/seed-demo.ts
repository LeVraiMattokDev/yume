/**
 * Fills a running daemon with demo data ("Dream" provider, no quota).
 *   YUME_DATA_DIR=/path pnpm --filter @yume/daemon seed:demo
 * Creates: a thread isolated in a worktree (with changes), root threads,
 * a pending approval, a sub-thread, a settled thread and MCP servers.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { PROTOCOL_VERSION, type ServerFrame, type Thread } from "@yume/protocol";

const dataDir = process.env.YUME_DATA_DIR ?? join(homedir(), ".yume");
const { url, token } = JSON.parse(readFileSync(join(dataDir, "daemon.json"), "utf8")) as { url: string; token: string };
const projectRoot = resolve(process.env.YUME_DEMO_PROJECT ?? join(homedir(), "projects", "yume"));
const secondProject = resolve(process.env.YUME_DEMO_PROJECT_2 ?? join(homedir(), "projects", "portfolio"));

const ws = new WebSocket(url);
let seq = 0;
const pending = new Map<number, (f: Extract<ServerFrame, { t: "res" }>) => void>();
const doneTurns = new Set<string>();

await new Promise<void>((ok, ko) => {
  ws.on("open", () => ws.send(JSON.stringify({ t: "auth", token, client: "seed", protocol: PROTOCOL_VERSION })));
  ws.on("error", ko);
  ws.on("message", (raw) => {
    const f = JSON.parse(String(raw)) as ServerFrame;
    if (f.t === "hello") ok();
    if (f.t === "res") pending.get(f.id)?.(f);
    if (f.t === "evt" && (f.event.type === "turn.completed" || f.event.type === "turn.failed")) doneTurns.add(f.event.turnId);
  });
});

function call<T>(method: string, params: unknown = {}): Promise<T> {
  const id = ++seq;
  return new Promise((ok, ko) => {
    pending.set(id, (f) => (f.ok ? ok(f.result as T) : ko(new Error(f.error?.message))));
    ws.send(JSON.stringify({ t: "req", id, method, params }));
  });
}

async function turn(threadId: string, text: string, wait = true) {
  await call("threads.subscribe", { threadId });
  const { turnId } = await call<{ turnId: string }>("threads.send", { threadId, text });
  while (wait && !doneTurns.has(turnId)) await new Promise((r) => setTimeout(r, 100));
}

const thread = (p: Record<string, unknown>) => call<Thread>("threads.create", p);

const yume = await call<{ id: string }>("projects.create", { name: "yume", path: projectRoot });
await call("projects.create", { name: "portfolio", path: secondProject });

// A thread isolated in its worktree, with real changes to review in the Git panel.
const iso = await thread({ projectId: yume.id, providerId: "mock", model: "moon", workspace: "worktree", title: "xterm.js terminal panel" });
await turn(iso.id, "Set up the thread's xterm.js terminal panel");
const wt = iso.cwd;
const css = join(wt, "apps/desktop/src/app.css");
appendFileSync(css, "\n/* Terminal: inner padding over the night sky */\n.yume-term {\n  padding-inline: 0.75rem;\n}\n");
const fmt = join(wt, "apps/desktop/src/lib/format.ts");
writeFileSync(fmt, readFileSync(fmt, "utf8").replace('if (abs < 45) return "now";', 'if (abs < 30) return "now";\n  if (abs < 45) return "seconds ago";'));
writeFileSync(join(wt, "apps/desktop/src/lib/terminal-theme.ts"), "/** Built-in terminal palette. */\nexport const NIGHT = \"#10285c\";\nexport const GLOW = \"#f5c25a\";\n");

const root = await thread({ projectId: yume.id, providerId: "mock", model: "moon", title: "Design system night mode" });
await turn(root.id, "Add a night mode to the design system");
await turn(root.id, "What about code blocks?");

const child = await thread({ projectId: yume.id, providerId: "mock", model: "cloud", parentThreadId: root.id, title: "Dusk contrast" });
await turn(child.id, "Check the dusk theme contrast");

const reconnect = await thread({ projectId: yume.id, providerId: "mock", model: "cloud", title: "WebSocket reconnect after sleep" });
await turn(reconnect.id, "Reconnect the WebSocket after the machine sleeps");

const old = await thread({ projectId: yume.id, providerId: "mock", model: "cloud", title: "Old picker mockup" });
await turn(old.id, "Rework the model picker mockup");
await call("threads.settle", { threadId: old.id });

// MCP servers: a local stdio server, Yume itself over HTTP, and a disabled server.
const inProject = join(projectRoot, "packages/daemon/scripts/demo-mcp-server.ts");
const demoServer = existsSync(inProject) ? inProject : resolve(import.meta.dirname, "demo-mcp-server.ts");
const notes = await call<{ id: string }>("mcp.add", { name: "notes", transport: { type: "stdio", command: "node", args: [demoServer] }, enabled: true });
const httpUrl = url.replace(/^ws/, "http").replace(/\/ws$/, "/mcp");
const loop = await call<{ id: string }>("mcp.add", {
  name: "yume",
  transport: { type: "http", url: httpUrl, headers: { Authorization: `Bearer ${token}` } },
  enabled: true,
});
await call("mcp.add", { name: "github", transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] }, enabled: false });
await call("mcp.connect", { serverId: notes.id });
await call("mcp.connect", { serverId: loop.id });

// Last: a thread in approval mode, stopped on its approval card (turn in progress).
const ask = await thread({ projectId: yume.id, providerId: "mock", model: "moon", mode: "approval-required", title: "Emit git.changed after edits" });
await turn(ask.id, "Emit git.changed after every file edit", false);

console.log(`demo ready: ${iso.id} (worktree), ${root.id}, ${ask.id} (pending approval)`);
ws.close();
