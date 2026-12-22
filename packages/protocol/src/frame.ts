/**
 * What the app and a page written by an agent say to each other, through `postMessage`.
 * The daemon serves the pages (`/frame/...`): `ui` for the small interfaces inside a reply, without any
 * network, `artifact` for whole pages, which may load libraries and fonts from a few known hosts.
 */
export const FRAME_KINDS = ["ui", "artifact"] as const;
export type FrameKind = (typeof FRAME_KINDS)[number];

export type ToFrame =
  /** `done` is false while the agent still writes. */
  | { type: "render"; content: string; done: boolean }
  | { type: "theme"; dark: boolean; tokens: Record<string, string> }
  /** The app's own fonts, for a page that may not load any. */
  | { type: "fonts"; faces: { family: string; data: ArrayBuffer }[] }
  /** What the user already answered through the page: it shows it, and does not ask again. */
  | { type: "sent"; texts: string[] };

export type FromFrame =
  /** The page is empty and waits for its content: after it opened, or reloaded itself. */
  | { type: "ready" }
  | { type: "size"; height: number }
  | { type: "error"; message: string }
  /** The user answers through the page: `text` goes to the agent. */
  | { type: "send"; text: string }
  | { type: "open"; url: string }
  /** Escape, pressed in the page, which had no use for it: the focus is the app's again. */
  | { type: "escape" };

/** What a page says, or null: agents write its code, so nothing about it is certain. */
export function readFrameMessage(data: unknown): FromFrame | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, height, message, text, url } = data as Record<string, unknown>;
  if (type === "ready" || type === "escape") return { type };
  if (type === "size" && typeof height === "number" && height >= 0) return { type, height };
  if (type === "error" && typeof message === "string") return { type, message: message.slice(0, 500) };
  if (type === "send" && typeof text === "string" && text.trim()) return { type, text: text.trim().slice(0, 4000) };
  if (type === "open" && typeof url === "string" && /^https?:\/\//i.test(url)) return { type, url };
  return null;
}
