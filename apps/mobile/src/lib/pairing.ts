import { normalizePairingCode, PAIR_PATH, PAIRING_CODE_LENGTH, remoteOrigin, type DevicePlatform, type PairedDevice, type RemoteAddress } from "@yume/protocol";

/** A computer this phone is paired with. */
export interface Computer {
  /** The same for every pairing with it. */
  id: string;
  name: string;
  deviceId: string;
  /** Where it can be reached, the last one that worked first. */
  addresses: { kind: RemoteAddress["kind"] | null; url: string }[];
}

export interface PairedComputer {
  computer: Computer;
  /** Key of this phone, for the keychain. */
  token: string;
}

/** A partial backup must not keep the phone from reaching the computers that are still usable. */
export function savedComputers(saved: unknown, insecure = false): Computer[] {
  if (!Array.isArray(saved)) return [];
  const computers: Computer[] = [];
  for (const entry of saved) {
    if (!entry || typeof entry.id !== "string" || !entry.id || typeof entry.deviceId !== "string" || !entry.deviceId || !Array.isArray(entry.addresses)) continue;
    const addresses: Computer["addresses"] = [];
    for (const item of entry.addresses) {
      const url = typeof item?.url === "string" && remoteOrigin(item.url, insecure);
      if (!url || addresses.some((a) => a.url === url)) continue;
      const kind = item.kind === "public" || item.kind === "tunnel" || item.kind === "tailnet" ? item.kind : null;
      addresses.push({ kind, url });
    }
    if (!addresses.length || computers.some((c) => c.id === entry.id)) continue;
    const name = typeof entry.name === "string" && entry.name ? entry.name : addresses[0]!.url;
    computers.push({ id: entry.id, deviceId: entry.deviceId, name, addresses });
  }
  return computers;
}

/**
 * - code: wrong, used or expired;
 * - unreachable: nothing answers there;
 * - old: Yume on that computer cannot pair the app yet.
 */
export class PairingError extends Error {
  constructor(readonly reason: "code" | "unreachable" | "old") {
    super(reason);
  }
}

/** Android waits for minutes for an address that does not answer: Tailscale off on the phone, for example. */
const PATIENCE_MS = 15_000;

export const isCode = (text: string) => normalizePairingCode(text).length === PAIRING_CODE_LENGTH;

/** Trades the code shown by a computer for a key of this phone. */
export async function pairWith(url: string, code: string, device: { name: string; platform: DevicePlatform }, request: typeof fetch = fetch): Promise<PairedComputer> {
  let res: Response;
  try {
    res = await request(url + PAIR_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: normalizePairingCode(code), device }),
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
  } catch {
    throw new PairingError("unreachable");
  }
  if (res.status === 403) throw new PairingError("code");
  // Before 0.6.2, /pair is a page like any other.
  if (res.status === 404 || res.status === 405) throw new PairingError("old");
  if (!res.ok) throw new PairingError("unreachable");
  const paired = (await res.json().catch(() => null)) as Partial<PairedDevice> | null;
  // A daemon that only knows browsers gives its own token: it is not kept.
  if (!paired?.deviceId || !paired.token || !paired.computerId) throw new PairingError("old");
  return {
    computer: { id: paired.computerId, name: paired.computerName || new URL(url).hostname, deviceId: paired.deviceId, addresses: [{ kind: null, url }] },
    token: paired.token,
  };
}

/**
 * What the computer says of its addresses, with the one in use first. That one stays even if the computer
 * does not know it, and so does one of a kind that is missing: its Tailscale may be off for the moment.
 * An old tunnel never leads there again.
 */
export function mergeAddresses(current: string, known: RemoteAddress[], before: Computer["addresses"]): Computer["addresses"] {
  const used = [...known, ...before].find((a) => a.url === current) ?? { kind: null, url: current };
  const missing = before.filter((a) => a.kind !== "tunnel" && a.url !== current && !known.some((k) => k.kind === a.kind || k.url === a.url));
  return [used, ...known.filter((a) => a.url !== current), ...missing];
}
