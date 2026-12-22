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
