import type {
  ContextUsage,
  ExecutionMode,
  MessagePart,
  McpServerConfig,
  ModelOption,
  ProviderAvailability,
  ProviderQuota,
  ProviderCapabilities,
  ProviderId,
  ToolCategory,
  TurnUsage,
} from "@yume/protocol";

/**
 * Minimal vocabulary a provider reports during a turn.
 * The TurnRunner turns it into persisted messages and ThreadEvents.
 */
export type ProviderEvent =
  /** CLI session id, reused for the next turn. `resumed`: its model may be one chosen earlier, not the agent's default. */
  | { type: "session"; sessionId: string; model?: string; resumed?: boolean }
  /** The provider accepted the prompt, independently of opening its session. */
  | { type: "submitted" }
  /** Assistant text fragment (streaming). */
  | { type: "text.delta"; text: string }
  /** Complete assistant text block (if the CLI does not stream). */
  | { type: "text"; text: string }
  | { type: "reasoning.delta"; text: string }
  | {
      type: "tool.start";
      toolId: string;
      name: string;
      title: string;
      category?: ToolCategory;
      input?: unknown;
      diff?: string;
    }
  /** Tool output may be unabridged for accounting. `unconfirmed` closes the display without proof of execution. */
  | { type: "tool.end"; toolId: string; imageSources?: string[]; output?: string; isError?: boolean; warning?: boolean; diff?: string; unconfirmed?: boolean }
  /** The provider refused this call before executing it. */
  | { type: "tool.skipped"; toolId: string }
  /** `cumulative`: API time, cost and split per model count the whole session, not this turn alone. */
  | { type: "usage"; usage: TurnUsage; cumulative?: boolean }
  /** What the context window holds now; fields left out keep their last value. */
  | ({ type: "window" } & Partial<ContextUsage>)
  /** The agent summarizes its session, on its own during a turn or because Yume asked. */
  | { type: "compaction"; status: "running" | "done" | "failed"; beforeTokens?: number; afterTokens?: number }
  /** Subscription limits reported by the CLI during the turn (Claude Code `rate_limit_event`). */
  | { type: "quota"; quota: ProviderQuota }
  /** Models the agent offers, announced when the session opens (ACP `session/new`). */
  | { type: "models"; models: ModelOption[] }
  /** Thinking levels the agent offers for a model ("" for its default one); empty: none. */
  | { type: "efforts"; model: string; efforts: string[] }
  /** Raw unstructured output (stderr, non-JSON lines): logged and visible in terminal mode. */
  | { type: "raw"; data: string }
  | { type: "error"; message: string }
  /** The earlier conversation went with the prompt (or sharing is off): a notice in the thread. */
  | { type: "context"; part: Extract<MessagePart, { kind: "context" }> };

/** Attachment stored on the daemon side for this turn. */
export interface StoredAttachment {
  name: string;
  mime: string;
  size: number;
  /** Absolute file path. */
  path: string;
  isImage: boolean;
}

/** Access to Yume's MCP server during a turn (Yume tools + interactive approvals). */
export interface YumeMcpAccess {
  url: string;
  token: string;
  /** Full name of the approval tool as the CLI sees it (e.g. mcp__yume__approval_prompt). */
  approvalTool: string;
  /** HTTP headers to attach (token + originating thread, so approvals land on the right thread). */
  headers: Record<string, string>;
}

export interface ApprovalRequest {
  toolName: string;
  /** The call it is about, as in its `tool.start`. */
  toolId?: string;
  title: string;
  input?: unknown;
  /** Counts as a refusal when nobody answers for this long; absent: waits as long as the turn. */
  expiresInMs?: number;
}

export type ApprovalDecision = "allow" | "deny";

/** How long the user has to answer Claude Code, which asks through a call it could otherwise leave open forever. */
export const APPROVAL_MS = 24 * 60 * 60_000;

export interface TurnContext {
  threadId: string;
  turnId: string;
  cwd: string;
  /** Folder of the project, when `cwd` may be a worktree of it. Absent in tests. */
  projectDir?: string;
  prompt: string;
  /** Compact the session instead of sending a prompt (only for `capabilities.compact`). */
  compact?: boolean;
  model: string | null;
  mode: ExecutionMode;
  /** Reasoning effort to apply, already matched to the levels the model offers; null: leave the agent's setting. */
  effort: string | null;
  /** Session to resume (null on the first turn). */
  sessionId: string | null;
  /**
   * Earlier conversation this agent has not seen, asked once per turn through `withContext`.
   * `fresh`: the agent starts a new session (none to resume, or resume failed). Absent in tests.
   */
  context?: (fresh: boolean) => SharedContext | null;
  /** Yume's note about the other providers (agent-note.ts), for an adapter with a system or developer prompt. */
  instructions?: string | null;
  /**
   * The same note as a prompt prefix, when the session does not have it, asked through `withContext`.
   * `carried`: the new session just got it in its system or developer prompt.
   */
  note?: (fresh: boolean, carried: boolean) => string | null;
  /** From an adapter that only learns in the session whether its agent takes Yume's MCP server. */
  yumeTools?: (reached: boolean) => void;
  /** Baku: what its agent must be told about itself before this prompt, if it does not know it yet. */
  brief?: (fresh: boolean) => string | null;
  /**
   * Baku: it reads pages anybody can write, so its agent only gets Yume's tools, the web and its own
   * folder. No other MCP server, and no terminal when the agent can go without.
   */
  confined?: boolean;
  /** One-shot text generation. Deny tools and never fall back to another model. */
  textOnly?: "title" | "reply";
  /** MCP servers enabled in Yume, injected into the CLI when possible. */
  mcpServers: McpServerConfig[];
  attachments: StoredAttachment[];
  yumeMcp: YumeMcpAccess | null;
  /** Turn-specific temporary folder (MCP config files…), deleted at the end. */
  scratchDir: string;
  /**
   * Asks the user for consent (approval card in the thread).
   * Resolves "allow" or "deny"; also "deny" if the turn is interrupted.
   */
  requestApproval: (req: ApprovalRequest) => Promise<ApprovalDecision>;
  signal: AbortSignal;
  emit: (event: ProviderEvent) => void;
}

export interface ProviderDescriptor {
  id: ProviderId;
  label: string;
  command: string | null;
  models: ModelOption[];
  defaultModel: string | null;
  capabilities: ProviderCapabilities;
  /** Install hint shown when the CLI is missing. */
  installHint?: string;
}

export interface ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  /** Detects whether the CLI is installed and usable on the daemon's machine. */
  detect(): Promise<ProviderAvailability>;
  /** How long an answer of `detect` holds, when asking is costly; 30 s otherwise. */
  readonly checkEveryMs?: number;
  /** How long a tool may take to answer before the agent gives up on it, in seconds; absent: long enough. */
  readonly toolSeconds?: number;
  /** Offered models; defaults to the descriptor's. */
  listModels?(): Promise<ModelOption[]>;
  /** The models, and the one it runs by default, of an agent that only tells them in a session: it is started for it. */
  askModels?(): Promise<{ models: ModelOption[]; used?: string }>;
  /** Final touch on the merged model list (listed, announced over ACP, learned names). */
  shapeModels?(models: ModelOption[]): ModelOption[];
  /** Runs a full turn. Resolves when the turn ends, rejects on failure. */
  runTurn(ctx: TurnContext): Promise<void>;
  /** Closes what stays open after a turn of this thread, or of every thread. Resolves once their folders are free. */
  release?(threadId?: string): Promise<void>;
}

/** What `TurnContext.context` hands over: prompt prefixes, and the notice for the thread. */
export interface SharedContext {
  /** Empty when sharing is off: the notice still says the agent started without the conversation. */
  text: string;
  /** Short form for a prompt passed as a command line argument. */
  tail: string;
  part: Extract<MessagePart, { kind: "context" }>;
}

/**
 * The prompt with the earlier conversation in front, when this agent has not seen it.
 * `argv`: the prompt goes on the command line, so only its short form fits.
 * A slash command is sent alone: a prefix would stop the CLI from reading it as a command. A Baku has none.
 * `carried`: this adapter put `instructions` in the system or developer prompt.
 */
export function withContext(ctx: TurnContext, fresh: boolean, argv: boolean, carried = false): string {
  if (!ctx.confined && ctx.prompt.trimStart().startsWith("/")) return ctx.prompt;
  const note = ctx.note?.(fresh, carried) ?? "";
  const prompt = `${ctx.brief?.(fresh) ?? ""}${ctx.prompt}`;
  const shared = ctx.context?.(fresh);
  if (!shared) return note + prompt;
  ctx.emit({ type: "context", part: shared.part });
  if (!shared.text) return note + prompt;
  return `${note}${argv ? shared.tail : shared.text}${prompt}`;
}

/** Prompt text extended with the attachments the CLI cannot receive natively. */
export function promptWithAttachments(prompt: string, attachments: StoredAttachment[], native: (a: StoredAttachment) => boolean = () => false) {
  const listed = attachments.filter((a) => !native(a));
  if (!listed.length) return prompt;
  const lines = listed.map((a) => `- ${a.name} (${a.mime}): ${a.path}`);
  return `${prompt}\n\nAttachments (local files to read if useful):\n${lines.join("\n")}`;
}
