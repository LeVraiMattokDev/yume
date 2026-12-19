import type { Id, Message, MessagePart, Project, QueuedMessage, Thread, TurnUsage, McpServerInfo } from "./entities.ts";

/**
 * Événements normalisés diffusés par le daemon.
 * Chaque provider (Claude Code, Codex…) traduit sa sortie brute vers ce vocabulaire commun ;
 * l'UI n'a jamais à connaître le format d'un CLI particulier.
 */
export type ThreadEvent =
  | { type: "thread.updated"; thread: Thread }
  | { type: "turn.started"; threadId: Id; turnId: Id; at: number }
  | { type: "message.created"; message: Message }
  /** Texte ajouté à la fin de la partie `partIndex` d'un message en cours. */
  | { type: "message.delta"; threadId: Id; messageId: Id; partIndex: number; kind: "text" | "reasoning"; text: string }
  /** Remplacement (ou ajout) complet d'une partie : utile pour les outils dont l'état change. */
  | { type: "message.part"; threadId: Id; messageId: Id; partIndex: number; part: MessagePart }
  | { type: "message.completed"; threadId: Id; messageId: Id; state: Message["state"] }
  | { type: "turn.completed"; threadId: Id; turnId: Id; usage?: TurnUsage; at: number }
  | { type: "turn.failed"; threadId: Id; turnId: Id; error: string; at: number }
  /** Sortie brute non structurée du CLI d'agent (stderr, lignes non JSON). */
  | { type: "terminal.output"; threadId: Id; turnId: Id; data: string }
  /** Flux du terminal intégré (shell du thread). */
  | { type: "terminal.data"; threadId: Id; terminalId: Id; data: string }
  | { type: "terminal.exit"; threadId: Id; terminalId: Id; exitCode: number | null }
  /** Les fichiers du dossier de travail ont probablement changé : l'UI relit le statut git. */
  | { type: "git.changed"; threadId: Id };

export type GlobalEvent =
  | { type: "project.updated"; project: Project }
  | { type: "project.deleted"; projectId: Id }
  | { type: "thread.deleted"; threadId: Id; projectId: Id }
  | { type: "mcp.updated"; server: McpServerInfo }
  /** File d'attente d'un thread modifiée (ajout, envoi, retrait). */
  | { type: "thread.queue"; threadId: Id; queue: QueuedMessage[] };

export type DaemonEvent = ThreadEvent | GlobalEvent;

/** Applique un événement de streaming à une liste de messages (utilisé côté UI et dans les tests). */
export function applyMessageEvent(messages: Message[], event: ThreadEvent): Message[] {
  switch (event.type) {
    case "message.created": {
      if (messages.some((m) => m.id === event.message.id)) return messages;
      return [...messages, event.message];
    }
    case "message.delta":
      return messages.map((m) => {
        if (m.id !== event.messageId) return m;
        const parts = [...m.parts];
        const existing = parts[event.partIndex];
        if (existing && (existing.kind === "text" || existing.kind === "reasoning")) {
          parts[event.partIndex] = { ...existing, text: existing.text + event.text };
        } else {
          parts[event.partIndex] = { kind: event.kind, text: event.text };
        }
        return { ...m, parts, updatedAt: Date.now() };
      });
    case "message.part":
      return messages.map((m) => {
        if (m.id !== event.messageId) return m;
        const parts = [...m.parts];
        parts[event.partIndex] = event.part;
        return { ...m, parts, updatedAt: Date.now() };
      });
    case "message.completed":
      return messages.map((m) => (m.id === event.messageId ? { ...m, state: event.state } : m));
    default:
      return messages;
  }
}
