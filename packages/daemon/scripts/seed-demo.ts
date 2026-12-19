/**
 * Remplit un daemon en marche avec des données de démonstration (provider « Rêve », sans quota).
 *   YUME_DATA_DIR=/chemin pnpm --filter @yume/daemon seed:demo
 * Options : --real-claude  ajoute un tour réel avec Claude Code (modèle haiku, lecture seule du README).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { PROTOCOL_VERSION, type ServerFrame } from "@yume/protocol";

const dataDir = process.env.YUME_DATA_DIR ?? join(homedir(), ".yume");
const { url, token } = JSON.parse(readFileSync(join(dataDir, "daemon.json"), "utf8")) as { url: string; token: string };
const repoRoot = resolve(import.meta.dirname, "../../..");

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

async function turn(threadId: string, text: string) {
  await call("threads.subscribe", { threadId });
  const { turnId } = await call<{ turnId: string }>("threads.send", { threadId, text });
  while (!doneTurns.has(turnId)) await new Promise((r) => setTimeout(r, 100));
}

const yume = await call<{ id: string }>("projects.create", { name: "yume", path: repoRoot });
await call("projects.create", { name: "portfolio", path: join(homedir(), "dev", "portfolio") });

const threads: [string, string | null, string[]][] = [
  ["mock", "lune", ["Prépare le panneau terminal xterm.js du thread"]],
  ["mock", "nuage", ["Reconnexion WebSocket après mise en veille"]],
  ["mock", "lune", ["Ajoute un mode nuit au design system", "Et pour les blocs de code ?"]],
];
if (process.argv.includes("--real-claude")) {
  threads.push(["claude-code", "haiku", ["Lis README.md et packages/daemon/src/providers/registry.ts, puis résume en trois puces comment ajouter un nouvel agent à Yume. Ne modifie aucun fichier."]]);
}

for (const [providerId, model, prompts] of threads) {
  const t = await call<{ id: string }>("threads.create", { projectId: yume.id, providerId, model });
  for (const p of prompts) await turn(t.id, p);
  console.log(`thread ${t.id} (${providerId}) prêt`);
}
ws.close();
