import type {
  ExecutionMode,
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
  /** CLI session id, reused for the next turn. */
  | { type: "session"; sessionId: string; model?: string }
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
  | { type: "tool.end"; toolId: string; output?: string; isError?: boolean; diff?: string }
  | { type: "usage"; usage: TurnUsage }
  /** Subscription limits reported by the CLI during the turn (Claude Code `rate_limit_event`). */
  | { type: "quota"; quota: ProviderQuota }
  /** Models the agent offers, announced when the session opens (ACP `session/new`). */
  | { type: "models"; models: ModelOption[] }
  /** Thinking levels the agent offers for a model ("" for its default one); empty: none. */
  | { type: "efforts"; model: string; efforts: string[] }
  /** Raw unstructured output (stderr, non-JSON lines): logged and visible in terminal mode. */
  | { type: "raw"; data: string }
  | { type: "error"; message: string };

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
  title: string;
  input?: unknown;
}

export type ApprovalDecision = "allow" | "deny";

export interface TurnContext {
  threadId: string;
  turnId: string;
  cwd: string;
  prompt: string;
  model: string | null;
  mode: ExecutionMode;
  /** Reasoning effort to apply, already matched to the levels the model offers; null: leave the agent's setting. */
  effort: string | null;
  /** Session to resume (null on the first turn). */
  sessionId: string | null;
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
  /** Offered models; defaults to the descriptor's. */
  listModels?(): Promise<ModelOption[]>;
  /** Final touch on the merged model list (listed, announced over ACP, learned names). */
  shapeModels?(models: ModelOption[]): ModelOption[];
  /** Runs a full turn. Resolves when the turn ends, rejects on failure. */
  runTurn(ctx: TurnContext): Promise<void>;
}

/** Prompt text extended with the attachments the CLI cannot receive natively. */
export function promptWithAttachments(prompt: string, attachments: StoredAttachment[], native: (a: StoredAttachment) => boolean = () => false) {
  const listed = attachments.filter((a) => !native(a));
  if (!listed.length) return prompt;
  const lines = listed.map((a) => `- ${a.name} (${a.mime}): ${a.path}`);
  return `${prompt}\n\nAttachments (local files to read if useful):\n${lines.join("\n")}`;
}
