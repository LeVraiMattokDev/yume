import type {
  ExecutionMode,
  McpServerConfig,
  ModelOption,
  ProviderAvailability,
  ProviderCapabilities,
  ProviderId,
  ToolCategory,
  TurnUsage,
} from "@yume/protocol";

/**
 * Vocabulaire minimal qu'un provider remonte pendant un tour.
 * Le TurnRunner le transforme en messages persistés et en ThreadEvents.
 */
export type ProviderEvent =
  /** Identifiant de session du CLI, à réutiliser pour le tour suivant. */
  | { type: "session"; sessionId: string; model?: string }
  /** Fragment de texte de l'assistant (streaming). */
  | { type: "text.delta"; text: string }
  /** Bloc de texte complet de l'assistant (si le CLI ne streame pas). */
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
  /** Sortie brute non structurée (stderr, lignes non JSON) : journalisée et visible en mode terminal. */
  | { type: "raw"; data: string }
  | { type: "error"; message: string };

/** Pièce jointe enregistrée côté daemon pour ce tour. */
export interface StoredAttachment {
  name: string;
  mime: string;
  size: number;
  /** Chemin absolu du fichier. */
  path: string;
  isImage: boolean;
}

/** Accès au serveur MCP de Yume pendant un tour (outils Yume + approbations interactives). */
export interface YumeMcpAccess {
  url: string;
  token: string;
  /** Nom complet de l'outil d'approbation tel que le CLI le voit (ex. mcp__yume__approval_prompt). */
  approvalTool: string;
  /** En-têtes HTTP à joindre (jeton + thread d'origine, pour rattacher les approbations au bon thread). */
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
  /** Session à reprendre (null au premier tour). */
  sessionId: string | null;
  /** Serveurs MCP activés dans Yume, à injecter dans le CLI si possible. */
  mcpServers: McpServerConfig[];
  attachments: StoredAttachment[];
  yumeMcp: YumeMcpAccess | null;
  /** Dossier temporaire propre au tour (fichiers de config MCP…), supprimé à la fin. */
  scratchDir: string;
  /**
   * Demande l'accord de l'utilisateur (carte d'approbation dans le thread).
   * Résout « allow » ou « deny » ; « deny » aussi si le tour est interrompu.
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
  /** Indication d'installation affichée quand le CLI est absent. */
  installHint?: string;
}

export interface ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  /** Détecte si le CLI est installé et utilisable sur la machine du daemon. */
  detect(): Promise<ProviderAvailability>;
  /** Modèles proposés ; par défaut ceux du descripteur. */
  listModels?(): Promise<ModelOption[]>;
  /** Exécute un tour complet. Résout à la fin du tour, rejette en cas d'échec. */
  runTurn(ctx: TurnContext): Promise<void>;
}

/** Texte du prompt enrichi des pièces jointes que le CLI ne sait pas recevoir nativement. */
export function promptWithAttachments(prompt: string, attachments: StoredAttachment[], native: (a: StoredAttachment) => boolean = () => false) {
  const listed = attachments.filter((a) => !native(a));
  if (!listed.length) return prompt;
  const lines = listed.map((a) => `- ${a.name} (${a.mime}) : ${a.path}`);
  return `${prompt}\n\nPièces jointes (fichiers locaux à lire si utile) :\n${lines.join("\n")}`;
}
