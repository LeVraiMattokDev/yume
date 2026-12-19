/**
 * Remplit un daemon en marche avec des données de démonstration (provider « Rêve », sans quota).
 *   YUME_DATA_DIR=/chemin pnpm --filter @yume/daemon seed:demo
 * Crée : un thread isolé dans un worktree (avec des modifications), des threads à la racine,
 * une approbation en attente, un sous-thread, un thread clôturé et des serveurs MCP.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { PROTOCOL_VERSION, type ServerFrame, type Thread } from "@yume/protocol";

const dataDir = process.env.YUME_DATA_DIR ?? join(homedir(), ".yume");
const { url, token } = JSON.parse(readFileSync(join(dataDir, "daemon.json"), "utf8")) as { url: string; token: string };
const projectRoot = resolve(process.env.YUME_DEMO_PROJECT ?? join(homedir(), "projets", "yume"));
const secondProject = resolve(process.env.YUME_DEMO_PROJECT_2 ?? join(homedir(), "projets", "portfolio"));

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

// Un thread isolé dans son worktree, avec de vraies modifications à relire dans le panneau Git.
const iso = await thread({ projectId: yume.id, providerId: "mock", model: "lune", workspace: "worktree", title: "Panneau terminal xterm.js" });
await turn(iso.id, "Prépare le panneau terminal xterm.js du thread");
const wt = iso.cwd;
const css = join(wt, "apps/desktop/src/app.css");
appendFileSync(css, "\n/* Terminal : marge intérieure sur le ciel de nuit */\n.yume-term {\n  padding-inline: 0.75rem;\n}\n");
const fmt = join(wt, "apps/desktop/src/lib/format.ts");
writeFileSync(fmt, readFileSync(fmt, "utf8").replace("if (abs < 45) return \"à l'instant\";", "if (abs < 30) return \"à l'instant\";\n  if (abs < 45) return \"il y a quelques secondes\";"));
writeFileSync(join(wt, "apps/desktop/src/lib/terminal-theme.ts"), "/** Palette du terminal intégré. */\nexport const NIGHT = \"#10285c\";\nexport const GLOW = \"#f5c25a\";\n");

const root = await thread({ projectId: yume.id, providerId: "mock", model: "lune", title: "Mode nuit du design system" });
await turn(root.id, "Ajoute un mode nuit au design system");
await turn(root.id, "Et pour les blocs de code ?");

const child = await thread({ projectId: yume.id, providerId: "mock", model: "nuage", parentThreadId: root.id, title: "Contrastes du crépuscule" });
await turn(child.id, "Vérifie les contrastes du thème crépuscule");

const reconnect = await thread({ projectId: yume.id, providerId: "mock", model: "nuage", title: "Reconnexion WebSocket après veille" });
await turn(reconnect.id, "Reconnexion WebSocket après mise en veille");

const old = await thread({ projectId: yume.id, providerId: "mock", model: "nuage", title: "Ancienne maquette du sélecteur" });
await turn(old.id, "Revois la maquette du sélecteur de modèle");
await call("threads.settle", { threadId: old.id });

// Serveurs MCP : un serveur stdio local, Yume lui-même en HTTP, et un serveur désactivé.
const inProject = join(projectRoot, "packages/daemon/scripts/demo-mcp-server.ts");
const demoServer = existsSync(inProject) ? inProject : resolve(import.meta.dirname, "demo-mcp-server.ts");
const carnet = await call<{ id: string }>("mcp.add", { name: "carnet", transport: { type: "stdio", command: "node", args: [demoServer] }, enabled: true });
const httpUrl = url.replace(/^ws/, "http").replace(/\/ws$/, "/mcp");
const loop = await call<{ id: string }>("mcp.add", {
  name: "yume",
  transport: { type: "http", url: httpUrl, headers: { Authorization: `Bearer ${token}` } },
  enabled: true,
});
await call("mcp.add", { name: "github", transport: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] }, enabled: false });
await call("mcp.connect", { serverId: carnet.id });
await call("mcp.connect", { serverId: loop.id });

// En dernier : un thread en mode approbation, arrêté sur sa carte d'accord (tour en cours).
const ask = await thread({ projectId: yume.id, providerId: "mock", model: "lune", mode: "approval-required", title: "Publier git.changed après les éditions" });
await turn(ask.id, "Publie git.changed après chaque édition de fichier", false);

console.log(`démo prête : ${iso.id} (worktree), ${root.id}, ${ask.id} (approbation en attente)`);
ws.close();
