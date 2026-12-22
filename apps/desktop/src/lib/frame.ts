import type { FrameKind } from "@yume/protocol";

/** Page of the daemon that runs what agents write, next to its WebSocket. */
export function frameUrl(daemonUrl: string, kind: FrameKind): string {
  const url = new URL(`frame/${kind}`, daemonUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.href;
}

/** The app's colors and fonts, for pages that should look like a part of it. */
export function themeTokens(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  const names = ["cloud", "cloud-warm", "cloud-shade", "cloud-line", "ink", "ink-soft", "ink-mute", "sky", "sky-ink", "glow", "ember", "ember-ink", "leaf", "leaf-ink"];
  return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(`--color-${name}`).trim()]));
}
