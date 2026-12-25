import type { Id } from "./entities.ts";

/**
 * Phones with the mobile app. Each one gets a key of its own when it pairs, never the token of the
 * daemon, so that one phone can be shut out without touching the others.
 */

export const DEVICE_PLATFORMS = ["ios", "android"] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];
export const DEVICE_NAME_MAX = 60;

/** Languages a push notification can be written in. */
export const PUSH_LOCALES = ["en", "fr", "de", "es"] as const;
export type PushLocale = (typeof PUSH_LOCALES)[number];

export interface Device {
  id: Id;
  name: string;
  platform: DevicePlatform;
  createdAt: number;
  /** Last time it signed in or left. */
  seenAt: number;
  online: boolean;
  /** Receives push notifications while the app is closed. */
  push: boolean;
}

/** Answer of `POST /pair` to `{ code, device: { name, platform } }`. */
export interface PairedDevice {
  /** Names the key when signing in (`ChallengeFrame.device`). */
  deviceId: Id;
  /** Key of this device: it signs like the token does. */
  token: string;
  /** The same for every pairing with this daemon, so that a phone pairs again instead of twice. */
  computerId: string;
  computerName: string;
}

/**
 * How a phone reaches the daemon from elsewhere.
 * - tailnet: `tailscale serve`, private;
 * - public: the address the user gave with `--public-url`;
 * - tunnel: a Cloudflare quick tunnel started by the daemon, with a new address each time.
 */
export interface RemoteAddress {
  kind: "tailnet" | "public" | "tunnel";
  /** HTTPS origin, without a path. */
  url: string;
}

export interface TunnelStatus {
  state: "off" | "starting" | "on" | "failed";
  /** Set when `on`. */
  url: string | null;
  /** Why it `failed`: cloudflared is not installed, or gave no tunnel. */
  problem: "missing" | "refused" | null;
}

/** Scheme of the links that open the mobile app. */
export const APP_SCHEME = "yume";

/** Link of a QR code the mobile app pairs with: the code stays after the "#", as in the web one. */
export const appPairLink = (url: string, code: string) => `${APP_SCHEME}://pair?url=${encodeURIComponent(url)}#pair=${code}`;

/** Address and code of a pairing link, the web one or the app's; null when it is not one. HTTPS only, unless `insecure`. */
export function parsePairLink(text: string, insecure = false): { url: string; code: string } | null {
  const [address = "", fragment = ""] = text.trim().split("#");
  const code = /^pair=([\w-]{8,9})$/.exec(fragment)?.[1];
  if (!code) return null;
  const app = new RegExp(`^${APP_SCHEME}:/{2,3}pair/?\\?url=([^&]+)$`).exec(address)?.[1];
  let target: string;
  try {
    target = app ? decodeURIComponent(app) : address;
  } catch {
    return null;
  }
  const url = remoteOrigin(target, insecure);
  return url ? { url, code } : null;
}

/** What was typed or scanned, as the origin of a daemon ("my-pc.tail1234.ts.net" gives "https://my-pc.tail1234.ts.net"); null when it cannot be one. */
export function remoteOrigin(text: string, insecure = false): string | null {
  const typed = text.trim();
  const match = /^(?:(https?):\/\/)?([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(:\d{1,5})?\/?$/i.exec(typed);
  if (!match) return null;
  const scheme = (match[1] ?? "https").toLowerCase();
  if (scheme === "http" && !insecure) return null;
  return `${scheme}://${match[2]!.toLowerCase()}${match[3] ?? ""}`;
}
