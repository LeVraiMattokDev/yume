/**
 * Fills a running daemon with demo data ("Dream" provider, no quota). The daemon must run with `--mock`.
 *   YUME_DATA_DIR=/path pnpm --filter @yume/daemon seed:demo
 * Creates: a thread isolated in a worktree (with changes), root threads,
 * a pending approval, sub-agents (done, failed, working), a settled thread, MCP servers and Bakus.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import WebSocket from "ws";
import { type Baku, type BakuCoat, type BakuMark, PROTOCOL_VERSION, type ServerFrame, type Thread } from "@yume/protocol";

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

// New installs default to Ask: demo turns run in Auto-edit unless a thread asks otherwise.
const thread = (p: Record<string, unknown>) => call<Thread>("threads.create", { mode: "auto-accept-edits", ...p });

const yume = await call<{ id: string }>("projects.create", { name: "yume", path: projectRoot });
await call("projects.create", { name: "portfolio", path: secondProject });

// A thread isolated in its worktree, with real changes to review in the Git panel.
const iso = await thread({ projectId: yume.id, providerId: "mock", model: "moon", workspace: "worktree", title: "xterm.js terminal panel" });
await turn(iso.id, "Set up the thread's xterm.js terminal panel");
const wt = iso.cwd;
const css = join(wt, "apps/desktop/src/app.css");
appendFileSync(css, "\n/* Terminal: inner padding over the night sky */\n.yume-term {\n  padding-inline: 0.75rem;\n}\n");
const fmt = join(wt, "apps/desktop/src/lib/format.ts");
writeFileSync(fmt, readFileSync(fmt, "utf8").replace("if (abs < 45) return getT().time.now;", "if (abs < 30) return getT().time.now;\n  if (abs < 45) return getT().time.seconds;"));
writeFileSync(join(wt, "apps/desktop/src/lib/terminal-theme.ts"), "/** Built-in terminal palette. */\nexport const NIGHT = \"#10285c\";\nexport const GLOW = \"#f5c25a\";\n");

const root = await thread({ projectId: yume.id, providerId: "mock", model: "moon", title: "Design system night mode" });
await turn(root.id, "Add a night mode to the design system");
await turn(root.id, "What about code blocks?");

// Sub-agents of that thread: one done, one failed, one still working (waiting on an approval).
const child = await thread({ projectId: yume.id, providerId: "mock", model: "cloud", parentThreadId: root.id, title: "Dusk contrast" });
await turn(child.id, "Check the dusk theme contrast");
const failed = await thread({ projectId: yume.id, providerId: "mock", model: "cloud", parentThreadId: root.id, title: "Icon stroke audit" });
await turn(failed.id, "Audit the icon stroke widths");
const working = await thread({ projectId: yume.id, providerId: "mock", model: "moon", mode: "approval-required", parentThreadId: root.id, title: "Night tokens" });
await turn(working.id, "Write the night color tokens", false);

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

// A thread without a project (runs in the home folder).
const loose = await thread({ providerId: "mock", model: "cloud", title: "Rename vacation photos" });
await turn(loose.id, "Rename the photos in ~/Pictures/2026 by date");

// Bakus that have not worked yet: `scripts/screenshots.mjs` serves the shop they visit and sends them there.
await call("settings.update", { bakus: true });
const baku = (name: string, coat: BakuCoat, mark: BakuMark, job: string) =>
  call<Baku>("bakus.create", { name, look: { coat, mark }, job, trust: "careful", providerId: "mock" });
const momo = await baku("Momo", "coral", "star", "Find the best price for the things I like, and tell me when one drops.");
await call("bakus.saveNote", { bakuId: momo.id, text: "The terrace is small: nothing wider than 40 cm." });
await call("bakus.saveRoutine", {
  bakuId: momo.id,
  title: "Lantern prices",
  prompt: "Tell me if a lantern costs less than last time.",
  trigger: { kind: "daily", time: "09:00", days: null },
  enabled: true,
});
const sora = await baku("Sora", "indigo", "moon", "Read the news I follow every morning, and keep only what matters.");
await call("bakus.saveRoutine", {
  bakuId: sora.id,
  title: "Morning paper",
  prompt: "Read the workshop journal and sum up what is new.",
  trigger: { kind: "daily", time: "08:00", days: [1, 2, 3, 4, 5] },
  enabled: true,
});
await baku("Yuzu", "amber", "leaf", "Write to people for me, politely and briefly.");
await baku("Nami", "sky", "wave", "Follow my orders, from the shop to my door.");
await baku("Kohaku", "moss", "spots", "Compare trains and hotels when I plan a trip.");
await baku("Tsuki", "plum", "none", "");

// Illustrative subscription limits and local usage for the Usage screen: the demo HOME has no
// CLI logins, so real limits cannot be read there. Never used outside the demo data folder.
{
  const db = new Database(join(dataDir, "yume.sqlite"));
  const now = Date.now();
  const h = 3_600_000;
  const quota = (groups: unknown, plan: string | null) => JSON.stringify({ groups, plan, checkedAt: now });
  // The demo provider never fails: mark the audit sub-agent as failed for the sidebar and its parent.
  db.prepare("UPDATE threads SET status = 'error' WHERE id = ?").run(failed.id);
  const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  put.run(
    "quota.claude-code",
    quota([{ name: null, windows: [{ kind: "5h", usedFraction: 0.36, resetsAt: now + 2.2 * h }, { kind: "week", usedFraction: 0.18, resetsAt: now + 4 * 24 * h }] }], null),
  );
  put.run(
    "quota.codex",
    quota([{ name: null, windows: [{ kind: "5h", usedFraction: 0.12, resetsAt: now + 3.5 * h }, { kind: "week", usedFraction: 0.88, resetsAt: now + 2 * 24 * h }] }], "plus"),
  );
  put.run(
    "quota.antigravity",
    quota(
      [
        { name: "Gemini Models", windows: [{ kind: "5h", usedFraction: 0.05, resetsAt: now + 4 * h }, { kind: "week", usedFraction: 0.1, resetsAt: now + 6 * 24 * h }] },
        { name: "Claude and GPT models", windows: [{ kind: "5h", usedFraction: 0, resetsAt: null }, { kind: "week", usedFraction: 0, resetsAt: null }] },
      ],
      null,
    ),
  );
  const log = db.prepare(
    "INSERT INTO usage_log (provider_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, turn_id, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)",
  );
  // provider, model, turns, then per turn: input, output, cache read, cache write.
  const turns: [string, string, number, number, number, number, number][] = [
    ["claude-code", "claude-opus-5-5", 14, 2_100, 6_800, 210_000, 14_000],
    ["claude-code", "claude-haiku-5-5", 9, 900, 420, 18_000, 0],
    ["claude-code", "claude-sonnet-5-5", 3, 1_600, 4_100, 96_000, 9_000],
    ["codex", "gpt-6.3-astra", 6, 22_000, 3_900, 61_000, 0],
    ["gemini", "gemini-4-neon", 3, 31_000, 2_600, 12_000, 0],
    ["antigravity", "gemini-4-hydrogen", 2, 14_017, 525, 9_303, 0],
    ["antigravity", "gemini-pro-orchestrator", 1, 8_200, 640, 0, 0],
  ];
  let turn = 0;
  for (const [provider, model, n, input, output, read, write] of turns) {
    for (let i = 0; i < n; i++) {
      const f = 1 + ((i * 7) % 5) / 10;
      log.run(provider, model, Math.round(input * f), Math.round(output * f), Math.round(read * f), Math.round(write * f), `demo-turn-${turn++}`, now - i * 9 * h);
    }
  }
  db.close();
}

console.log(`demo ready: ${iso.id} (worktree), ${root.id}, ${ask.id} (pending approval)`);
ws.close();
