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

/**
 * Niveau d'autonomie accordé à l'agent pour un thread.
 * - approval-required : chaque outil sensible attend un accord (carte d'approbation dans le thread).
 * - auto-accept-edits : les éditions de fichiers passent, les commandes restent encadrées.
 * - full-access : aucune demande, sandbox désactivée quand le CLI le permet.
 */
export type ExecutionMode = "approval-required" | "auto-accept-edits" | "full-access";

export const EXECUTION_MODES: ExecutionMode[] = ["approval-required", "auto-accept-edits", "full-access"];

export interface ThreadWorktree {
  /** Chemin absolu du worktree git dédié au thread. */
  path: string;
  branch: string;
  /** Référence de départ (branche ou commit) au moment de la création. */
  baseRef: string;
}

export interface Thread {
  id: Id;
  projectId: Id;
  title: string;
  providerId: ProviderId;
  model: string | null;
  status: ThreadStatus;
  mode: ExecutionMode;
  /** Dossier où travaille l'agent : racine du projet ou worktree du thread. */
  cwd: string;
  worktree: ThreadWorktree | null;
  /** Thread parent (sous-agent lancé depuis un autre thread). */
  parentThreadId: Id | null;
  /** Thread clôturé : masqué de la liste par défaut, toujours consultable. */
  archivedAt: number | null;
  /** Identifiant de session côté CLI (session Claude Code, thread Codex…) pour reprendre la conversation. */
  providerSessionId: string | null;
  createdAt: number;
  updatedAt: number;
}

export type MessageRole = "user" | "assistant" | "system";

/** Famille d'un appel d'outil, pour choisir le bon bloc d'activité dans l'UI. */
export type ToolCategory = "command" | "read" | "edit" | "search" | "web" | "mcp" | "agent" | "plan" | "other";

export type MessagePart =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | {
      kind: "tool";
      toolId: string;
      name: string;
      category?: ToolCategory;
      /** Résumé court lisible (« Lecture · src/app.ts »). */
      title: string;
      input?: unknown;
      output?: string;
      /** Diff unifié pour les éditions de fichiers, quand le provider le fournit ou qu'on peut le déduire. */
      diff?: string;
      status: "running" | "done" | "error";
    }
  | {
      kind: "attachment";
      name: string;
      mime: string;
      size: number;
      /** Chemin du fichier côté daemon (transmis à l'agent). */
      path: string;
    }
  | {
      kind: "approval";
      requestId: string;
      toolName: string;
      title: string;
      input?: unknown;
      status: "pending" | "allowed" | "denied" | "expired";
    };

/** Message en file d'attente : envoyé automatiquement quand le tour en cours se termine. */
export interface QueuedMessage {
  id: Id;
  threadId: Id;
  text: string;
  attachments: { name: string; mime: string; size: number }[];
  createdAt: number;
}

/** Demande d'approbation en attente de réponse (tour en cours). */
export interface PendingApproval {
  threadId: Id;
  turnId: Id;
  requestId: Id;
  toolName: string;
  title: string;
  input?: unknown;
  createdAt: number;
}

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
  | { state: "missing"; reason: string; installHint?: string }
  | { state: "planned" };

/** Ce que Yume sait faire avec un provider donné. */
export interface ProviderCapabilities {
  /** Reprise de la conversation au tour suivant. */
  resume: boolean;
  /** Serveurs MCP de Yume injectés dans le CLI. */
  mcp: boolean;
  /** Cartes d'approbation interactives (sinon le mode « approbation » refuse les outils sensibles). */
  interactiveApproval: boolean;
  /** Images transmises comme images (sinon : chemin du fichier dans le prompt). */
  images: boolean;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** Binaire CLI piloté (claude, codex, gemini…). */
  command: string | null;
  models: ModelOption[];
  defaultModel: string | null;
  availability: ProviderAvailability;
  capabilities: ProviderCapabilities;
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
  /** Dossier personnel côté daemon : l'UI l'abrège en « ~ » dans les chemins. */
  homeDir: string;
  dataDir: string;
  /** Point d'entrée du serveur MCP de Yume sur la machine du daemon (même jeton que le WebSocket). */
  mcpUrl: string;
  /** Port d'écoute du daemon (recettes de tunnel affichées dans l'UI). */
  port: number;
  /** Adresse publique du serveur MCP derrière un tunnel ou un reverse proxy (`--public-url`), sinon null. */
  publicMcpUrl: string | null;
}

/* ------------------------------------------------------------------ */
/* Git                                                                 */
/* ------------------------------------------------------------------ */

export type GitFileStatus = "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";

export interface GitFileChange {
  path: string;
  oldPath?: string;
  status: GitFileStatus;
  staged: boolean;
  additions: number | null;
  deletions: number | null;
}

export interface GitStatus {
  isRepo: boolean;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFileChange[];
  /** Horodatage de la lecture (statut « en direct »). */
  at: number;
}

export interface GitDiff {
  path: string;
  /** Diff unifié (vide si binaire). */
  diff: string;
  binary: boolean;
}

/* ------------------------------------------------------------------ */
/* Terminal                                                            */
/* ------------------------------------------------------------------ */

export interface TerminalSession {
  terminalId: Id;
  threadId: Id;
  cwd: string;
  /** "pty" : vrai terminal (node-pty). "pipe" : repli sans pseudo-terminal (pas de TUI). */
  backend: "pty" | "pipe";
  shell: string;
  /** Sortie déjà émise, pour réafficher le terminal après un rechargement de l'UI. */
  backlog: string;
}
