import type { Id } from "./entities.ts";

/**
 * Bakus (獏): bots with a name, a job, their own browser and their own conversation.
 * Beta, off until `Settings.bakus` is turned on.
 */

export const BAKU_COATS = ["indigo", "rose", "amber", "moss", "sky", "plum", "coral", "ink"] as const;
export type BakuCoat = (typeof BAKU_COATS)[number];

export const BAKU_MARKS = ["moon", "star", "wave", "leaf", "spots", "none"] as const;
export type BakuMark = (typeof BAKU_MARKS)[number];

/** How a Baku is drawn. */
export interface BakuLook {
  coat: BakuCoat;
  mark: BakuMark;
}

/**
 * - careful: asks before it sends, publishes, deletes, signs or buys;
 * - free: only asks before it buys.
 */
export type BakuTrust = "careful" | "free";

export interface Baku {
  id: Id;
  name: string;
  look: BakuLook;
  /** What it is for, in the user's words. */
  job: string;
  trust: BakuTrust;
  /** Its browser is a real window on the screen: some sites refuse a hidden one. */
  windowed: boolean;
  /** Its conversation. The agent, model and effort are those of this thread. */
  threadId: Id;
  createdAt: number;
  updatedAt: number;
}

export interface BakuTab {
  id: string;
  title: string;
  url: string;
}

/** A question the page asks in a box of the browser itself, which freezes it until it is answered. */
export interface BakuDialog {
  kind: "confirm" | "prompt";
  message: string;
}

/** What a Baku's browser is doing now. Never saved. */
export interface BakuState {
  bakuId: Id;
  /** "signin": closed, the user has the same profile open in an ordinary window. */
  browser: "off" | "starting" | "on" | "signin";
  /** Who has the mouse and the keyboard. The Baku waits while the user has them. */
  holder: "baku" | "user";
  tabs: BakuTab[];
  activeTab: string | null;
  dialog: BakuDialog | null;
  /** When the last picture of its screen was taken (`bakus.shot`); null: none yet. */
  shotAt: number | null;
  /** Next run of its routines. */
  nextRunAt: number | null;
  /** The last thing it told the user, shortened. "Nothing new." and answers cut short do not count. */
  said: { text: string; at: number } | null;
}

/** What the user let a Baku do on a site without asking again ("Always here"). */
export interface BakuAllowed {
  kind: "send" | "publish" | "delete" | "sign" | "upload";
  site: string;
}

/** Something a Baku keeps in mind between conversations. The user can read and edit it. */
export interface BakuNote {
  id: Id;
  bakuId: Id;
  text: string;
  createdAt: number;
  updatedAt: number;
}

/** Times are those of the daemon's machine. Days: 0 is Sunday; null: every day. */
export type RoutineTrigger =
  | { kind: "every"; minutes: number }
  | { kind: "daily"; time: string; days: number[] | null }
  | { kind: "once"; at: number }
  /** Looks at a page and only wakes the Baku when its text changed: looking costs no tokens. */
  | { kind: "watch"; url: string; minutes: number };

export interface BakuRoutine {
  id: Id;
  bakuId: Id;
  title: string;
  /** What the Baku is told when the routine runs. */
  prompt: string;
  trigger: RoutineTrigger;
  enabled: boolean;
  nextAt: number | null;
  lastAt: number | null;
  /** Last run: "ran", "unchanged" (watched page), or why it could not run. */
  lastOutcome: string | null;
  createdAt: number;
}

/** Shortest time between two runs of a routine, in minutes. */
export const ROUTINE_MIN_MINUTES = 5;

/** Mouse and keyboard of the user, while they hold a Baku's browser. Positions are shares of the screen, 0 to 1. */
export type BakuInput =
  | { type: "mouse"; action: "move" | "down" | "up"; x: number; y: number; button: "left" | "right" | "middle" | "none"; clicks: number; modifiers: number }
  | { type: "wheel"; x: number; y: number; dx: number; dy: number; modifiers: number }
  | { type: "key"; action: "down" | "up"; key: string; code: string; keyCode: number; modifiers: number }
  | { type: "text"; text: string };

/** Reply of a Baku that found nothing worth telling after a routine: shown as a quiet line, no notification. */
export const NOTHING_NEW = "Nothing new.";
