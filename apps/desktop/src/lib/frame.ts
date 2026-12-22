import type { FrameKind, FromFrame } from "@yume/protocol";

/** Page of the daemon that runs what agents write, next to its WebSocket. */
export function frameUrl(daemonUrl: string, kind: FrameKind): string {
  const url = new URL(`frame/${kind}`, daemonUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.href;
}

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

/** The app's colors and fonts, for pages that should look like a part of it. */
export function themeTokens(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  const names = ["cloud", "cloud-warm", "cloud-shade", "cloud-line", "ink", "ink-soft", "ink-mute", "sky", "sky-ink", "glow", "ember", "ember-ink", "leaf", "leaf-ink"];
  return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(`--color-${name}`).trim()]));
}
