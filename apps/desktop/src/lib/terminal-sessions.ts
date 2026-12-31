import { MAX_TERMINAL_SLOTS, type RpcParams, type TerminalSession, type TerminalSummary } from "@yume/protocol";

/** A null id asks for a new shell in an empty slot. It is never a wildcard. */
export interface TerminalTarget {
  slot: number;
  terminalId: string | null;
}

/** Only an unknown method means an old daemon. A timeout must not open another shell. */
export async function listTerminals(list: () => Promise<TerminalSummary[]>, exited: ReadonlySet<string>, invalid = "Invalid terminal list") {
  let items: TerminalSummary[];
  try {
    items = await list();
  } catch (error) {
    if (error instanceof Error && /^unknown method\b/i.test(error.message)) return null;
    throw error;
  }
  if (!Array.isArray(items) || items.length > MAX_TERMINAL_SLOTS) throw new Error(invalid);
  const slots = new Set<number>();
  const ids = new Set<string>();
  for (const item of items) {
    if (!item || !Number.isInteger(item.slot) || item.slot < 1 || item.slot > MAX_TERMINAL_SLOTS ||
      typeof item.terminalId !== "string" || !item.terminalId || typeof item.shell !== "string" || !item.shell ||
      slots.has(item.slot) || ids.has(item.terminalId)) throw new Error(invalid);
    slots.add(item.slot);
    ids.add(item.terminalId);
  }
  return items.filter((item) => !exited.has(item.terminalId)).sort((a, b) => a.slot - b.slot);
}

/** Reconnect only to the same shell. An exited slot can be restarted deliberately. */
export function terminalTarget(live: TerminalSummary[] | null, previous: TerminalTarget | null): TerminalTarget | null {
  if (!previous) return live?.[0] ?? { slot: 1, terminalId: null };
  if (!live) return previous.slot === 1 ? previous : null;
  return live.find((item) => item.slot === previous.slot && item.terminalId === previous.terminalId) ?? null;
}

export function openParams(threadId: string, target: TerminalTarget, legacy: boolean, size: { cols: number; rows: number }): RpcParams<"terminal.open"> {
  if (legacy && target.slot !== 1) throw new Error("This computer only supports one terminal");
  return { threadId, ...size, ...(!legacy && { slot: target.slot, expectedTerminalId: target.terminalId }) };
}

export function expectedSession(session: TerminalSession, threadId: string, target: TerminalTarget) {
  return session.threadId === threadId && (session.slot ?? 1) === target.slot &&
    typeof session.terminalId === "string" && !!session.terminalId && (target.terminalId === null || target.terminalId === session.terminalId);
}
