import { MAX_TERMINAL_SLOTS, type TerminalSession, type TerminalSummary } from "@yume/protocol";
import type { ConnectionTarget } from "./daemon-client.ts";
import { terminalTarget, type TerminalTarget } from "./terminal-sessions.ts";

/** Reopening a panel on this computer should return to the same shell, if it still exists. */
const selected = new WeakMap<ConnectionTarget, Map<string, number>>();

export function rememberTerminal(target: ConnectionTarget | null, threadId: string, slot: number | null) {
  if (!target) return;
  if (!slot || slot === 1) {
    selected.get(target)?.delete(threadId);
    return;
  }
  const slots = selected.get(target) ?? new Map<string, number>();
  slots.set(threadId, slot);
  selected.set(target, slots);
}

/** An old daemon has no list. Never try an extra slot on one: it would open terminal one. */
export function terminalTabs(target: ConnectionTarget | null, threadId: string, list: TerminalSummary[] | null) {
  const live = (list ?? [])
    .filter(({ slot }) => Number.isInteger(slot) && slot >= 1 && slot <= MAX_TERMINAL_SLOTS)
    .sort((a, b) => a.slot - b.slot);
  const preferred = target && selected.get(target)?.get(threadId);
  const slot = live.find((item) => item.slot === preferred)?.slot ?? live[0]?.slot ?? 1;
  return { live, slot, multiple: list !== null };
}

/** Pin the id at selection time, even if an exit arrives before the next render. */
export function selectTerminal(live: TerminalSummary[], slot: number): TerminalTarget {
  return { slot, terminalId: live.find((item) => item.slot === slot)?.terminalId ?? null };
}

/** Automatic reconnection needs proof of the previous shell. An old daemon requires an explicit refresh. */
export function resumeTerminal(list: TerminalSummary[] | null, previous: TerminalTarget) {
  return list && terminalTarget(list, previous);
}

/** Keep an exited shell on screen for Enter to restart it, without reviving it on a tab switch. */
export function terminalSlots(live: TerminalSummary[], current: number) {
  return [...new Set([current, ...live.map((item) => item.slot)])].sort((a, b) => a - b);
}

export function freeTerminalSlot(slots: number[]) {
  for (let slot = 1; slot <= MAX_TERMINAL_SLOTS; slot++) {
    if (!slots.includes(slot)) return slot;
  }
  return null;
}

/** Replace an old id for this slot. A late exit for that id cannot remove the replacement. */
export function withTerminal(live: TerminalSummary[], { slot = 1, terminalId, shell }: TerminalSession) {
  return [...live.filter((item) => item.slot !== slot && item.terminalId !== terminalId), { slot, terminalId, shell }];
}

/** A deliberate stop may only reveal another live shell. With none left the panel closes. */
export function afterTerminalStop(live: TerminalSummary[], slot: number) {
  const remaining = live.filter((item) => item.slot !== slot).sort((a, b) => a.slot - b.slot);
  const next = remaining.findLast((item) => item.slot < slot) ?? remaining[0];
  return { live: remaining, slot: next?.slot ?? null };
}
