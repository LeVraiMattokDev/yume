import { PAIR_PATH } from "@yume/protocol";
import { isTauri } from "./connection.ts";
import type { ConnectionTarget } from "./daemon-client.ts";

/** The app as the daemon serves it, to a phone or a browser: neither the desktop shell nor Vite. */
export const isServedApp = () => !isTauri() && !import.meta.env.DEV;

/** The WebSocket of the daemon that served the page. */
export const socketUrl = ({ protocol, host }: Pick<Location, "protocol" | "host">) => `${protocol === "https:" ? "wss" : "ws"}://${host}/ws`;

export const codeOfHash = (hash: string) => /^#pair=([\w-]+)$/.exec(hash)?.[1] ?? null;

/** The code of the link that opened the app, taken out of the address at once. */
export const linkedCode = takeLinkedCode();

function takeLinkedCode(): string | null {
  if (typeof window === "undefined") return null;
  const code = codeOfHash(window.location.hash);
  if (code) window.history.replaceState(window.history.state, "", window.location.pathname);
  return code;
}

/**
 * On iOS an app on the home screen has its own storage, apart from Safari: pairing in Safari first
 * would have to be done again, so the app asks to be added before that.
 */
export function needsInstall(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

/** The daemon does not take this code: wrong, used or expired. */
export class CodeRefused extends Error {}

/** Trades the code a computer showed for the access to its daemon. */
export async function claimPairing(code: string): Promise<ConnectionTarget> {
  const res = await fetch(PAIR_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  if (res.status === 403) throw new CodeRefused();
  if (!res.ok) throw new Error(`${PAIR_PATH}: ${res.status}`);
  const { token } = (await res.json()) as { token: string };
  return { url: socketUrl(window.location), token };
}
