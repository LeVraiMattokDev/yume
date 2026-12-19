import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname, platform } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

export interface DaemonConfig {
  host: string;
  port: number;
  mode: "local" | "remote";
  dataDir: string;
  dbPath: string;
  token: string;
  /** Origines autorisées pour la connexion WebSocket (navigateur / webview Tauri). */
  allowedOrigins: string[];
  hostname: string;
  platform: string;
  /** "pipe" (défaut, robuste pour les flux JSON) ou "pty" (node-pty, pour le mode terminal). */
  processMode: "pipe" | "pty";
  /** Active le provider de démonstration « Rêve » (sans appel réseau). */
  enableMock: boolean;
  /** N'injecte pas le serveur MCP de Yume dans les agents (YUME_NO_AGENT_MCP=1). */
  disableYumeMcp: boolean;
  /**
   * Adresse publique du daemon derrière un tunnel ou un reverse proxy (ex. https://yume.exemple.ch),
   * affichée dans l'écran MCP pour brancher un assistant distant. `--public-url` ou YUME_PUBLIC_URL.
   */
  publicUrl: string | null;
}

/** Fichier lu par l'app desktop (Tauri) et par le serveur Vite en dev pour se connecter au daemon local. */
export interface ConnectionFile {
  url: string;
  token: string;
  pid: number;
  startedAt: number;
}

const DEFAULT_PORT = 7420;

export function loadConfig(argv = process.argv.slice(2), env = process.env): DaemonConfig {
  const { values } = parseArgs({
    args: argv,
    options: {
      host: { type: "string" },
      port: { type: "string" },
      "data-dir": { type: "string" },
      remote: { type: "boolean", default: false },
      "allow-origin": { type: "string", multiple: true },
      pty: { type: "boolean", default: false },
      mock: { type: "boolean" },
      "public-url": { type: "string" },
    },
    strict: false,
  });

  const remote = Boolean(values.remote) || env.YUME_MODE === "remote";
  const host = (values.host as string | undefined) ?? env.YUME_HOST ?? (remote ? "0.0.0.0" : "127.0.0.1");
  const port = Number((values.port as string | undefined) ?? env.YUME_PORT ?? DEFAULT_PORT);
  const dataDir = resolve((values["data-dir"] as string | undefined) ?? env.YUME_DATA_DIR ?? join(homedir(), ".yume"));
  mkdirSync(dataDir, { recursive: true });

  const token = env.YUME_TOKEN ?? loadOrCreateToken(dataDir);
  const extraOrigins = [
    ...((values["allow-origin"] as string[] | undefined) ?? []),
    ...(env.YUME_ALLOWED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean) ?? []),
  ];

  return {
    host,
    port,
    mode: remote ? "remote" : "local",
    dataDir,
    dbPath: join(dataDir, "yume.sqlite"),
    token,
    allowedOrigins: [
      "tauri://localhost",
      "http://tauri.localhost",
      "https://tauri.localhost",
      "http://localhost:1420",
      "http://127.0.0.1:1420",
      ...extraOrigins,
    ],
    hostname: env.YUME_HOSTNAME || hostname(),
    platform: platform(),
    processMode: values.pty || env.YUME_PROCESS_MODE === "pty" ? "pty" : "pipe",
    enableMock: (values.mock as boolean | undefined) ?? env.YUME_ENABLE_MOCK !== "0",
    disableYumeMcp: env.YUME_NO_AGENT_MCP === "1",
    publicUrl: normalizePublicUrl((values["public-url"] as string | undefined) ?? env.YUME_PUBLIC_URL),
  };
}

function normalizePublicUrl(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    console.warn(`[yume] Adresse publique ignorée (URL invalide) : ${value}`);
    return null;
  }
}

function loadOrCreateToken(dataDir: string): string {
  const file = join(dataDir, "token");
  if (existsSync(file)) {
    const token = readFileSync(file, "utf8").trim();
    if (token.length >= 32) return token;
  }
  const token = randomBytes(32).toString("base64url");
  writeFileSync(file, token + "\n", { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows : les permissions POSIX ne s'appliquent pas, le dossier utilisateur protège le fichier.
  }
  return token;
}

export function writeConnectionFile(config: DaemonConfig): string {
  const file = join(config.dataDir, "daemon.json");
  const connectHost = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
  const data: ConnectionFile = {
    url: `ws://${connectHost}:${config.port}/ws`,
    token: config.token,
    pid: process.pid,
    startedAt: Date.now(),
  };
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  return file;
}
