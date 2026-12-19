/**
 * Entités persistées par le daemon et exposées à l'UI.
 * Les dates sont des timestamps en millisecondes (epoch).
 */

export type Id = string;

export interface Project {
  id: Id;
  name: string;
  /** Chemin absolu du dossier de travail, côté machine du daemon. */
  path: string;
  createdAt: number;
  updatedAt: number;
}

export type ThreadStatus = "idle" | "running" | "error";

export interface Thread {
  id: Id;
  projectId: Id;
  title: string;
  providerId: ProviderId;
  model: string | null;
  status: ThreadStatus;
  /** Identifiant de session côté CLI (session Claude Code, thread Codex…) pour reprendre la conversation. */
  providerSessionId: string | null;
  createdAt: number;
  updatedAt: number;
}

export type MessageRole = "user" | "assistant" | "system";

export type MessagePart =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | {
      kind: "tool";
      toolId: string;
      name: string;
      /** Résumé court lisible (« Lecture de src/app.ts »). */
      title: string;
      input?: unknown;
      output?: string;
      status: "running" | "done" | "error";
    };

export interface Message {
  id: Id;
  threadId: Id;
  turnId: Id | null;
  role: MessageRole;
  parts: MessagePart[];
  /** "streaming" tant que le provider écrit encore dans ce message. */
  state: "streaming" | "complete" | "error";
  createdAt: number;
  updatedAt: number;
}

export interface TurnUsage {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  durationMs?: number;
}

/** Identifiants des providers connus. La liste est ouverte : un provider tiers peut s'enregistrer. */
export type ProviderId =
  | "claude-code"
  | "codex"
  | "gemini"
  | "cursor"
  | "antigravity"
  | "mock"
  | (string & {});

export interface ModelOption {
  id: string;
  label: string;
  hint?: string;
}

export type ProviderAvailability =
  | { state: "ready"; version?: string }
  | { state: "missing"; reason: string }
  | { state: "planned" };

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** Binaire CLI piloté (claude, codex, gemini…). */
  command: string | null;
  models: ModelOption[];
  defaultModel: string | null;
  availability: ProviderAvailability;
}

export type McpTransportConfig =
  | { type: "stdio"; command: string; args?: string[]; env?: Record<string, string>; cwd?: string }
  | { type: "http"; url: string; headers?: Record<string, string> };

export interface McpServerConfig {
  id: Id;
  name: string;
  transport: McpTransportConfig;
  enabled: boolean;
}

export type McpServerState =
  | { status: "disconnected" }
  | { status: "connecting" }
  | { status: "connected"; toolCount: number; serverVersion?: string }
  | { status: "error"; error: string };

export interface McpServerInfo extends McpServerConfig {
  state: McpServerState;
}

export interface McpToolInfo {
  serverId: Id;
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface DaemonInfo {
  name: "yume-daemon";
  version: string;
  /** "local" : écoute sur la boucle locale. "remote" : exposé sur le réseau (VPS). */
  mode: "local" | "remote";
  platform: string;
  hostname: string;
  dataDir: string;
}
