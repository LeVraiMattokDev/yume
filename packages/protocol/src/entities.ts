import type { ArtifactKind, DesignKind } from "./artifacts.ts";

/**
 * Entities persisted by the daemon and exposed to the UI.
 * Dates are timestamps in milliseconds (epoch).
 */

export type Id = string;

export interface Project {
  id: Id;
  name: string;
  /** Absolute path of the working directory, on the daemon's machine. */
  path: string;
  /**
   * Built-in project holding the threads started without a project. Its folder follows the
   * `scratchDir` setting (home folder by default). There is at most one.
   */
  scratch: boolean;
  /** Absent from an older daemon, which cannot do it. */
  setup?: ProjectSetup | null;
  createdAt: number;
  updatedAt: number;
}

/** "compacting": Yume has the agent summarize its session; messages sent meanwhile are queued. */
export type ThreadStatus = "idle" | "running" | "compacting" | "error";

/**
 * Autonomy level granted to the agent for a thread.
 * - approval-required: every sensitive tool waits for consent (approval card in the thread).
 * - auto-accept-edits: file edits go through, commands stay gated.
 * - full-access: no prompts, sandbox disabled when the CLI allows it.
 */
export type ExecutionMode = "approval-required" | "auto-accept-edits" | "full-access";

export const EXECUTION_MODES: ExecutionMode[] = ["approval-required", "auto-accept-edits", "full-access"];

/** What a new worktree of the project needs before an agent can work in it. */
export interface ProjectSetup {
  /** Files git ignores, copied from the project folder: paths in it, with `*` and `**`. */
  copy: string[];
  /** Command run once in a new worktree, before the agent starts. */
  install: string | null;
  /** Command that starts the app, offered in the terminal of its threads. */
  run: string | null;
}

export interface ThreadWorktree {
  /** Absolute path of the thread's dedicated git worktree. */
  path: string;
  branch: string;
  /** Base ref (branch or commit) at creation time. */
  baseRef: string;
  /** What Yume wrote in the folder git keeps for it: another worktree made at the same place does not have it. Absent when an older Yume made it. */
  mark?: string;
  /** Identity of its folder on the disk, to know it when git no longer can. */
  folder?: string;
  /** Identities of the folders its removals could not empty: files in use kept them there. */
  left?: string[];
  /** Commit its branch was on when the worktree was removed. */
  head?: string;
  /** Just checked out: the next turn starts with the setup of the project. */
  bare?: boolean;
  /** Where the folders of `left` went, once out of their place. */
  aside?: string[];
}

export interface Thread {
  id: Id;
  projectId: Id;
  title: string;
  providerId: ProviderId;
  model: string | null;
  status: ThreadStatus;
  mode: ExecutionMode;
  /** Reasoning effort chosen for the thread; null: the agent's own setting. See `effectiveEffort`. */
  effort: string | null;
  /** False: the user keeps this thread's agent to its own provider. Absent (older daemon): true. */
  crossProvider?: boolean;
  /** Directory where the agent works: project root or the thread's worktree. */
  cwd: string;
  worktree: ThreadWorktree | null;
  /** Parent thread (subagent launched from another thread). */
  parentThreadId: Id | null;
  /** Conversation of a Baku: shown in its own place, never among the project's threads. */
  bakuId: Id | null;
  /** Settled thread: hidden from the list by default, still viewable. */
  archivedAt: number | null;
  /** CLI-side session id (Claude Code session, Codex thread...) used to resume the conversation. */
  providerSessionId: string | null;
  /**
   * Every agent session this thread opened, by provider: switching back to an agent resumes its own
   * session, and it only receives the messages after `seenMessageId`. Null until a first session opens.
   */
  sessions: { [providerId: string]: AgentSession } | null;
  createdAt: number;
  updatedAt: number;
}

/** Title of a thread from its first message, null when that has no text. Never cuts an emoji in half. */
export function titleFrom(text: string): string | null {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? line.slice(0, 59).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…" : line || null;
}

/** One agent's session in a thread. */
export interface AgentSession {
  sessionId: string;
  /** Last message of the thread this session has seen; null: none yet (session opened this turn). */
  seenMessageId: string | null;
  /** Mark of the last note about the other providers this session was given (see the daemon's agent-note.ts). */
  note?: string;
  /** What its context window holds; absent until the agent reports it. */
  context?: ContextUsage;
  /** Running totals of the whole session, from agents that report those instead of each turn (Claude Code). */
  totals?: SessionTotals;
  /** Fingerprint of the Baku brief this session was given last; absent once a compaction dropped it. */
  brief?: string;
}

/** How full an agent's context window is, as it last reported. */
export interface ContextUsage {
  usedTokens: number;
  /** Size of the window; null when the agent does not say it. */
  windowTokens: number | null;
  /** Where the agent compacts by itself, when that is before the end of the window. */
  compactAt?: number;
  /** Tokens sent with every request whatever was said: "system_prompt", "system_tools", "skills"... */
  fixed?: { id: string; tokens: number }[];
}

export type SessionTotals = Pick<TurnUsage, "costUsd" | "models" | "apiMs">;

/** Tokens a session can hold before its agent compacts it; null when unknown. */
export const contextLimit = (c: ContextUsage): number | null => c.compactAt ?? c.windowTokens;

/** Share of `contextLimit` from which Yume compacts between two turns, before the agent has to in the middle of one. */
export const BACKGROUND_COMPACT_AT = 0.8;

export type MessageRole = "user" | "assistant" | "system";

/** Tool call family, used to pick the right activity block in the UI. */
export type ToolCategory = "command" | "read" | "edit" | "search" | "web" | "mcp" | "agent" | "plan" | "other";

export type ToolImage = { kind: "project" | "attachment" | "external"; path: string } | { kind: "remote"; url: string } | { kind: "unavailable" };

export type MessagePart =
  | { kind: "text"; text: string }
  /** A message to a Baku that the user did not type: one of its routines, or another Baku. */
  | { kind: "origin"; by: "routine" | "baku"; name: string }
  /** The user asked for a design with this message. */
  | { kind: "design"; of: DesignKind }
  /** The user sent this message with an interface drawn in a reply. `to` names it: "<message>:<part>:<place in its text>". */
  | { kind: "answer"; to: string }
  | { kind: "reasoning"; text: string }
  | {
      kind: "tool";
      toolId: string;
      name: string;
      category?: ToolCategory;
      /** Short readable summary ("Read · src/app.ts"). */
      title: string;
      input?: unknown;
      output?: string;
      images?: ToolImage[];
      /** Unified diff for file edits, when the provider supplies it or it can be inferred. */
      diff?: string;
      status: "running" | "done" | "error";
      /** It went well, but its output names something the user may not expect. */
      warning?: boolean;
    }
  | {
      kind: "attachment";
      name: string;
      mime: string;
      size: number;
      /** File path on the daemon side (passed to the agent). */
      path: string;
    }
  | {
      /** Earlier messages of the thread given to an agent that had not seen them (agent switch). */
      kind: "context";
      /** False: sharing is turned off in Settings, the agent started without the conversation. */
      shared: boolean;
      /** Agents whose replies were shared ("Claude Code"). */
      agents: string[];
      /** Messages shared, and messages left out to fit the budget (all of them are in `file`). */
      messages: number;
      omitted: number;
      /** Rough size of what was sent, in tokens. */
      tokens: number;
    }
  | {
      /** The agent summarized the conversation to free its context window. */
      kind: "compaction";
      status: "running" | "done" | "failed";
      beforeTokens?: number;
      afterTokens?: number;
    }
  /** An artifact the agent made or changed at this point of its reply, as it was then. */
  | { kind: "artifact"; artifactId: Id; version: number; title: string; artifactKind: ArtifactKind }
  | {
      kind: "approval";
      requestId: string;
      toolName: string;
      /** The call it is about, when the agent tells. */
      toolId?: string;
      title: string;
      input?: unknown;
      status: "pending" | "allowed" | "denied" | "expired";
    };

/** Queued message: sent automatically when the current turn ends. */
export interface QueuedMessage {
  id: Id;
  threadId: Id;
  /** The turn it will start. */
  turnId: Id;
  text: string;
  attachments: { name: string; mime: string; size: number }[];
  design?: DesignKind;
  /** The interface it was sent with, as in the `answer` part. */
  answerTo?: string;
  createdAt: number;
}

/** Approval request awaiting an answer (turn in progress). */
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
  /** Agent that started this reply, even if the thread later switches agents. */
  providerId?: string;
  /** Full duration and estimated output rate excluding observed tool and approval waits. */
  turnStats?: { durationMs: number; waitMs?: number; apiMs?: number; averageTps?: number };
  parts: MessagePart[];
  /** "streaming" while the provider is still writing to this message. */
  state: "streaming" | "complete" | "error";
  createdAt: number;
  updatedAt: number;
}

/** A message whose text holds the words searched (`threads.search`), with what surrounds them on one line. */
export interface MessageHit {
  threadId: Id;
  messageId: Id;
  before: string;
  /** Exactly as written in the message: its accents, case and line breaks. */
  match: string;
  after: string;
}

/** Tokens one model spent. `inputTokens` never includes cache reads or writes. */
export interface ModelTokens {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** API price the agent itself reported for this model (Claude Code). */
  costUsd?: number;
}

export interface TurnUsage {
  /** Input billed at the base rate: cache reads and writes are counted apart. */
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** API price the agent itself reported (Claude Code). */
  costUsd?: number;
  durationMs?: number;
  /** Provider-reported model request time, including prompt processing. */
  apiMs?: number;
  /** Model that answered, when the agent says so. */
  model?: string;
  /** Split per model when the agent reports it (Claude Code `modelUsage`). */
  models?: ModelTokens[];
}

/** Everything a thread spent so far, summed over its finished turns (`threads.usage`). */
export interface ThreadUsage {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Reported by the agent, else estimated from public API prices; null when no price is known. */
  costUsd: number | null;
}

/** Known provider ids. The list is open: a third-party provider can register itself. */
export type ProviderId =
  | "claude-code"
  | "codex"
  | "gemini"
  | "cursor"
  | "antigravity"
  | "mistral-vibe"
  | "mock"
  | (string & {});

export interface ModelOption {
  id: string;
  /** Exact name with its version when known ("Claude Opus 5.5", "GPT-6.3-Astra"). */
  label: string;
  hint?: string;
  /** Full model id an alias currently points to ("opus" → "claude-opus-5-5"), as last reported by the CLI. */
  resolved?: string;
  /** Alias that currently runs this model ("opus"): threads that use the alias show this entry. */
  alias?: string;
  /** Reasoning effort levels the agent accepts for this model, lowest first. Absent: no effort setting. */
  efforts?: string[];
}

/** Entry of a model id in a list: the id itself, else the alias or the full name of an entry. */
export function findModel(models: ModelOption[], id: string): ModelOption | undefined {
  return models.find((m) => m.id === id) ?? models.find((m) => m.alias === id) ?? models.find((m) => m.resolved === id);
}

/** Known effort levels, lowest first. Agents may offer others ("persistent"); those match exactly. */
export const EFFORT_LADDER = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;

/**
 * Level actually sent for a chosen effort: the same one when the model offers it, otherwise the
 * closest offered level (the next lower one first), or null when the model has no effort setting.
 */
export function effectiveEffort(chosen: string | null | undefined, efforts: readonly string[] | undefined): string | null {
  if (!chosen || !efforts?.length) return null;
  if (efforts.includes(chosen)) return chosen;
  const ladder: readonly string[] = EFFORT_LADDER;
  const rank = ladder.indexOf(chosen);
  if (rank === -1) return null;
  const ranked = efforts.filter((e) => ladder.includes(e)).sort((a, b) => ladder.indexOf(a) - ladder.indexOf(b));
  const below = ranked.filter((e) => ladder.indexOf(e) < rank);
  return below[below.length - 1] ?? ranked[0] ?? null;
}

export type ProviderAvailability =
  | { state: "ready"; version?: string }
  | { state: "missing"; reason: string; installHint?: string }
  | { state: "auth-required"; loginCommand: string }
  | { state: "unavailable"; reason: string }
  /** Not known yet: it takes long to answer. `providers.changed` follows. */
  | { state: "checking" }
  | { state: "planned" };

/** What Yume can do with a given provider. */
export interface ProviderCapabilities {
  /** Resumes the conversation on the next turn. */
  resume: boolean;
  /** Yume's MCP servers injected into the CLI. */
  mcp: boolean;
  /** Interactive approval cards (otherwise "approval" mode rejects sensitive tools). */
  interactiveApproval: boolean;
  /** Images passed as images (otherwise: file path in the prompt). */
  images: boolean;
  /** Compacts a session on request, between turns (otherwise only when the agent decides to). */
  compact?: boolean;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** CLI binary being driven (claude, codex, gemini...). */
  command: string | null;
  models: ModelOption[];
  defaultModel: string | null;
  availability: ProviderAvailability;
  capabilities: ProviderCapabilities;
  /** Shown in the pickers (Settings: providers you use). */
  enabled: boolean;
}

/** Daemon-side settings, shared by every client of the daemon. */
export interface Settings {
  /** Providers shown in the pickers; null: all of them. */
  enabledProviders: ProviderId[] | null;
  /** Provider of new threads; null: the first ready one. */
  defaultProviderId: ProviderId | null;
  defaultModelId?: string | null;
  mobileModel?: { providerId: string; model: string } | null;
  /** Execution mode of new threads. */
  defaultMode: ExecutionMode;
  /** Reasoning effort of new threads; null: the agent's own setting. */
  defaultEffort: string | null;
  /** Working folder of threads without a project; null: the home folder. */
  scratchDir: string | null;
  /** Give the earlier conversation to an agent that joins a thread (agent switch). */
  shareContext: boolean;
  /** Compact a nearly full context between turns, for the agents that can (`capabilities.compact`). */
  replySuggestions?: boolean;
  autoCompact: boolean;
  /** Tell agents they may use every enabled provider, unless the user says otherwise. Absent (older daemon): unknown. */
  crossProvider?: boolean;
  /** Which models an agent may pick on a provider, for cost. Overrides the note given to agents. */
  modelRules?: ModelRule[];
  /** Models pinned under Favorites in the picker, in order. */
  favoriteModels: FavoriteModel[];
  /** Beta: bots with their own browser. Off: hidden, and their routines wait. */
  bakus: boolean;
  /** Prompts to reuse, offered by "/" in the composer, in order. */
  prompts: SavedPrompt[];
}

/** Only models whose id or label contains one of `allow` (case ignored). An empty list rules the provider out. */
export interface ModelRule {
  providerId: ProviderId;
  allow: string[];
}

/** Cursor bills other labs' models on top of its plan: agents only pick its Grok and Composer ones. */
export const DEFAULT_MODEL_RULES: ModelRule[] = [{ providerId: "cursor", allow: ["grok", "composer"] }];

export interface SavedPrompt {
  id: string;
  /** What is typed after "/" to find it. */
  name: string;
  text: string;
}

export interface FavoriteModel {
  providerId: ProviderId;
  /** Id of the model in the agent's list ("" for its default entry). */
  model: string;
}

/* ------------------------------------------------------------------ */
/* Subscription usage                                                  */
/* ------------------------------------------------------------------ */

export type QuotaWindowKind = "5h" | "day" | "week" | "month" | "other";

/** One rate limit window, as reported by the provider (never estimated by Yume). */
export interface QuotaWindow {
  /** Provider window identifier within its group, when distinct windows can share a kind. */
  id?: string;
  kind: QuotaWindowKind;
  /** Share of the window already used, 0 to 1. */
  usedFraction: number;
  /** Reset time (ms epoch), when known. */
  resetsAt: number | null;
  /** Length of the window, when the provider tells it. */
  durationMs?: number;
  /** Limit that only counts some models ("Fable"); `name` is null until a turn tells which ones. */
  scope?: { id: string; name: string | null };
}

export interface QuotaGroup {
  /** Models sharing these limits ("Gemini Models"), null when there is a single group. */
  name: string | null;
  windows: QuotaWindow[];
}

export interface ProviderQuota {
  groups: QuotaGroup[];
  /** Subscription plan when the provider tells it ("plus", "pro"...). */
  plan: string | null;
  /** When these numbers were read (ms epoch). */
  checkedAt: number;
}

/** Tokens spent through Yume, counted by the daemon. */
export interface LocalUsage {
  turns: number;
  /** Input billed at the base rate; cache reads and writes are counted apart, as in ModelUsage. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  /** Turns among `turns` whose agent gave no token count. Absent from a daemon that does not tell. */
  unmeasured?: number;
}

/** One entry of a project folder (Files tool). Paths are relative to the thread's folder, with "/". */
export interface FileEntry {
  name: string;
  path: string;
  /**
   * - outside: a link that leads out of the folder, never opened;
   * - loop: a link back to a folder above it, never expanded;
   * - special: a pipe, socket or device, never opened.
   */
  kind: "dir" | "file" | "outside" | "loop" | "special";
  size?: number;
}

export interface FileListing {
  path: string;
  entries: FileEntry[];
  /** More entries than shown. */
  truncated: boolean;
}

export interface FilePreview {
  path: string;
  size: number;
  /**
   * - text: `content` holds the start of the file (UTF-8), `truncated` when it goes on;
   * - image: `dataUrl` holds it;
   * - binary: not shown;
   * - large: an image too large to show.
   */
  kind: "text" | "image" | "binary" | "large";
  content?: string;
  dataUrl?: string;
  truncated?: boolean;
}

/** Whether a page can be shown inside Yume, read from its headers by the daemon (Browser tool). */
export interface PageProbe {
  url: string;
  /** "ok": can be framed; "blocked": X-Frame-Options or CSP refuse it; "unreachable": no answer. */
  status: "ok" | "blocked" | "unreachable";
  /** HTTP status, when there was an answer. */
  httpStatus?: number;
  /** Header that refuses framing ("x-frame-options: DENY"), or the network error. */
  reason?: string;
}

export type UsagePeriod = "24h" | "7d" | "30d" | "90d" | "all";

/** List price in USD per million tokens. */
export interface TokenPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** What one model spent in one slice of the period. */
export interface UsagePoint {
  /** Index in `UsageReport.starts`. */
  slice: number;
  /** Input, output, cache reads and cache writes. */
  tokens: number;
  costUsd: number | null;
}

/** Tokens one model spent through Yume over a period, with what they would cost on the public API. */
export interface ModelUsage {
  providerId: ProviderId;
  /** Exact model id when known ("claude-opus-5-5"); null when the agent never said which model ran. */
  model: string | null;
  label: string;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** API equivalent in USD; null when no public price is known. */
  costUsd: number | null;
  /** Where the estimate comes from: the agent's own figure, the public price list, or both. */
  source: "agent" | "prices" | "both" | null;
  /** False when some turns of this model could not be priced. */
  complete: boolean;
  /** Today's list price; null when none is known. */
  price: TokenPrice | null;
  /** What the cache saved at list prices, its writes deducted; null when the price is unknown. */
  savedUsd: number | null;
  /** Slices with usage only, oldest first. */
  points: UsagePoint[];
}

export interface UsageReport {
  period: UsagePeriod;
  /** Length of a slice. "all" goes from days to weeks, then months, as the history grows. */
  unit: "hour" | "day" | "week" | "month";
  /** Start of every slice (ms epoch) in the reader's time zone, oldest first, empty slices included. */
  starts: number[];
  /** Turns per agent: one turn can use several models, so the models do not add up to it. */
  agents: { providerId: ProviderId; turns: number }[];
  /** Most expensive first. */
  models: ModelUsage[];
  /** Date of the price list used for estimates ("2026-12-19"). */
  pricesAsOf: string;
}

/** What apps up to 0.5.0 show: the totals of a period, which is not cut in slices. */
export interface UsageTotals extends Pick<UsageReport, "models" | "pricesAsOf"> {
  period: UsagePeriod;
  /** Start of the period (ms epoch); null for all time. */
  since: number | null;
  turns: number;
  costUsd: number | null;
}

export interface ProviderUsage {
  providerId: ProviderId;
  label: string;
  /**
   * - ok: `quota` holds the provider's own numbers;
   * - pending: supported, nothing read yet (Claude Code: after the first turn or a check);
   * - unsupported: the CLI does not expose its quota (`quota` may still hold the plan, without any group);
   * - missing: CLI not installed;
   * - error: the check failed (`error`).
   */
  status: "ok" | "pending" | "unsupported" | "missing" | "error";
  quota: ProviderQuota | null;
  error?: string;
  /** How a refresh works: free call, a tiny model request (Claude Code), free but some seconds long (Mistral Vibe), or not possible. */
  refresh: "free" | "request" | "slow" | "none";
  local: { last5h: LocalUsage; last7d: LocalUsage };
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

/** Command of an editor that opens a folder. */
export type EditorId = "code" | "cursor" | "windsurf";

export interface DaemonInfo {
  name: "yume-daemon";
  version: string;
  /** "local": listens on loopback. "remote": exposed on the network (VPS). */
  mode: "local" | "remote";
  platform: string;
  hostname: string;
  /** Home directory on the daemon side: the UI shortens it to "~" in paths. */
  homeDir: string;
  dataDir: string;
  /** Endpoint of Yume's MCP server on the daemon's machine (same token as the WebSocket). */
  mcpUrl: string;
  /** Daemon listening port (for the tunnel recipes shown in the UI). */
  port: number;
  /** Public URL of the MCP server behind a tunnel or reverse proxy (`--public-url`), otherwise null. */
  publicMcpUrl: string | null;
  /** Serves the frame that runs what agents write (`/frame/...`). Absent on older daemons. */
  frame?: boolean;
  /** Serves the app itself, for a phone to open and pair. */
  web?: boolean;
  /** The first editor found on its computer. */
  editor?: EditorId | null;
  /** Pairs the mobile app, each phone with its own key. Absent on older daemons. */
  devices?: boolean;
  /** Remembers an accepted threads.send under the client's requestId. */
  sendReceipts?: boolean;
  /** Can return a draft before a dequeue or rewind removes its only copy. */
  draftPreview?: boolean;
}

/* ------------------------------------------------------------------ */
/* Git                                                                 */
/* ------------------------------------------------------------------ */

export type GitFileStatus = "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";

/** A commit reachable from the thread's current branch or detached HEAD. */
export interface GitLogEntry {
  /** Full object id, also used to request the files and diff. */
  hash: string;
  subject: string;
  author: string;
  /** Commit time in Unix milliseconds. */
  timestamp: number;
}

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
  /** Opaque identity of the checked out branch, index and changed paths for this review. */
  revision?: string;
  /** The thread's folder is gone. */
  missing?: boolean;
  /** Why git will not open the repository, when there is one (it belongs to another user, for instance). */
  refusal?: string | null;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Changed files of the thread's folder, by their path in the repository. */
  files: GitFileChange[];
  /** Where that folder is in the repository: "packages/app/", or "" for its root. Absent from an older daemon. */
  prefix?: string;
  /** Timestamp of the read ("live" status). */
  at: number;
}

export interface GitDiff {
  path: string;
  /** Full commit used for the old side, when available. For worktree commits this is the merge base. */
  beforeCommit?: string;
  /** Unified diff (empty if binary). */
  diff: string;
  binary: boolean;
  /** The daemon reached its preview limit and returned only the start of the diff. */
  truncated?: boolean;
  /** Both versions of an image as data URLs, when they are asked for. Without one that does not exist or is too large. */
  images?: { before?: string; after?: string };
}

/** Where the thread's branch stands, beside its `GitStatus`. */
export interface GitOverview {
  /** Branch of these commits, null on a detached HEAD. */
  branch: string | null;
  /** Commit it is on, null before the first one. */
  head: string | null;
  /**
   * What the branch is compared with: the base of a worktree, else the default branch of the remote.
   * Null on that branch itself, or when there is none to compare with.
   */
  base: { ref: string; head: string; ahead: number; behind: number } | null;
  /** The commits the base does not have, newest first and cut at 30, else the latest few. */
  commits: GitLogEntry[];
}

export type PullRequestState = "draft" | "open" | "merged" | "closed";
export type PullRequestReview = "approved" | "changes-requested" | "required";
/** `skipped`: it ended without a verdict (skipped, neutral). */
export type CheckState = "failed" | "running" | "passed" | "skipped";

export interface PullRequestCheck {
  name: string;
  /** Workflow it belongs to, when it has one. */
  group?: string;
  state: CheckState;
  /** Its page, always http or https. */
  url?: string;
  durationMs?: number;
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  state: PullRequestState;
  /** Null when nobody reviewed it and nobody has to. */
  review: PullRequestReview | null;
  /** It cannot be merged as it is. */
  conflicts: boolean;
  base: string;
  /** Commit the remote has for it: behind the local one until a push. */
  head: string;
  additions: number;
  deletions: number;
  files: number;
  checks: PullRequestCheck[];
}

/**
 * The pull request of a thread's branch, or why there is none to show:
 * `none`: no pull request for this branch. `no-remote`: nowhere to open one. `no-cli`: the GitHub CLI is not
 * installed. `signed-out`: it has no account. `unsupported`: the remote is not on GitHub. `offline`: GitHub did
 * not answer.
 */
export type PullRequestReport =
  | { state: "found"; pullRequest: PullRequest }
  | { state: "none" | "no-remote" | "no-cli" | "signed-out" | "unsupported" | "offline" }
  | { state: "failed"; reason: string };

/* ------------------------------------------------------------------ */
/* Terminal                                                            */
/* ------------------------------------------------------------------ */

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface TerminalSession {
  terminalId: Id;
  threadId: Id;
  /** One-based slot within the thread. Older daemons only support slot one and omit it. */
  slot?: number;
  cwd: string;
  /** "pty": real terminal (node-pty). "pipe": fallback without a pseudo-terminal (no TUIs). */
  backend: "pty" | "pipe";
  /** Build of Windows that runs the pty: it draws the screen again when the size changes. Absent elsewhere. */
  windowsBuild?: number;
  shell: string;
  /** Output already emitted, to redraw the terminal after a UI reload. */
  backlog: string;
  /** Sizes the backlog was printed for, in order, each with its number of characters. Absent from an older daemon. */
  sizes?: (TerminalSize & { length: number })[];
}

/** A live shell, without its scrollback. */
export type TerminalSummary = Pick<TerminalSession, "terminalId" | "shell"> & { slot: number };
