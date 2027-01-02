import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, platform } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { daemonDataDir } from "./paths.ts";

export const TAURI_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"] as const;

export interface DaemonConfig {
  host: string;
  port: number;
  mode: "local" | "remote";
  dataDir: string;
  dbPath: string;
  token: string;
  /** Origins allowed to open the WebSocket connection (browser / Tauri webview). */
  allowedOrigins: string[];
  hostname: string;
  platform: string;
  /** "pipe" (default, robust for JSON streams) or "pty" (node-pty, for terminal mode). */
  processMode: "pipe" | "pty";
  /** Adds the "Dream" demo provider, for tests and work on the UI (`--mock`). Never on by default. */
  enableMock: boolean;
  /** Do not inject Yume's MCP server into agents (YUME_NO_AGENT_MCP=1). */
  disableYumeMcp: boolean;
  /** Do not fetch the prices of new models (YUME_NO_PRICE_FEED=1). */
  disablePriceFeed: boolean;
  /**
   * Public address of the daemon behind a tunnel or reverse proxy (e.g. https://yume.example.com),
   * shown on the MCP screen to connect a remote assistant. `--public-url` or YUME_PUBLIC_URL.
   */
  publicUrl: string | null;
  /** The built app, served to phones and browsers; null when it was not built. */
  webDir: string | null;
}

/** File read by the desktop app (Tauri) and by the Vite dev server to connect to the local daemon. */
export interface ConnectionFile {
  url: string;
  token: string;
  pid: number;
  startedAt: number;
}

const DEFAULT_PORT = 7420;
const MIN_TOKEN = 32;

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
  const dataDir = resolve((values["data-dir"] as string | undefined) ?? daemonDataDir(env));
  mkdirSync(dataDir, { recursive: true });

  const token = env.YUME_TOKEN?.trim() || loadOrCreateToken(dataDir);
  // The daemon signs with it for anybody who asks: a short one could be guessed from that.
  if (token.length < MIN_TOKEN) throw new Error(`YUME_TOKEN is too short: ${MIN_TOKEN} characters at least.`);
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
      ...TAURI_ORIGINS,
      "http://localhost:1420",
      "http://127.0.0.1:1420",
      ...extraOrigins,
    ],
    hostname: env.YUME_HOSTNAME || hostname(),
    platform: platform(),
    processMode: values.pty || env.YUME_PROCESS_MODE === "pty" ? "pty" : "pipe",
    enableMock: Boolean(values.mock) || env.YUME_ENABLE_MOCK === "1",
    disableYumeMcp: env.YUME_NO_AGENT_MCP === "1",
    disablePriceFeed: env.YUME_NO_PRICE_FEED === "1",
    publicUrl: normalizePublicUrl((values["public-url"] as string | undefined) ?? env.YUME_PUBLIC_URL),
    webDir: findWebDir(),
  };
}

/** Next to the bundled daemon, or in the repository once `apps/desktop` is built. */
function findWebDir(): string | null {
  const dirs = ["./web/", "../../../apps/desktop/dist/"].map((path) => fileURLToPath(new URL(path, import.meta.url)));
  return dirs.find((dir) => existsSync(join(dir, "index.html"))) ?? null;
}

function normalizePublicUrl(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    console.warn(`[yume] Ignoring public address (invalid URL): ${value}`);
    return null;
  }
}

function loadOrCreateToken(dataDir: string): string {
  const file = join(dataDir, "token");
  if (existsSync(file)) {
    const token = readFileSync(file, "utf8").trim();
    if (token.length >= MIN_TOKEN) return token;
  }
  const token = randomBytes(32).toString("base64url");
  writeFileSync(file, token + "\n", { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows: POSIX permissions do not apply, the user folder protects the file.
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

/** Nobody is sent to the port of a daemon that is gone. Another one may have written the file since. */
export function removeConnectionFile(file: string) {
  try {
    if ((JSON.parse(readFileSync(file, "utf8")) as ConnectionFile).pid === process.pid) rmSync(file);
  } catch {
    // Already gone.
  }
}
