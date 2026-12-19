import type { ModelOption, ProviderAvailability, ProviderId, TurnUsage } from "@yume/protocol";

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
  | { type: "tool.start"; toolId: string; name: string; title: string; input?: unknown }
  | { type: "tool.end"; toolId: string; output?: string; isError?: boolean }
  | { type: "usage"; usage: TurnUsage }
  /** Sortie brute non structurée (stderr, lignes non JSON) : journalisée et visible en mode terminal. */
  | { type: "raw"; data: string }
  | { type: "error"; message: string };

export interface TurnContext {
  threadId: string;
  turnId: string;
  cwd: string;
  prompt: string;
  model: string | null;
  /** Session à reprendre (null au premier tour). */
  sessionId: string | null;
  signal: AbortSignal;
  emit: (event: ProviderEvent) => void;
}

export interface ProviderDescriptor {
  id: ProviderId;
  label: string;
  command: string | null;
  models: ModelOption[];
  defaultModel: string | null;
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
