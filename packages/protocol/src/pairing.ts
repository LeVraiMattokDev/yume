/**
 * A phone joins with a short code shown by a computer that is already connected: the token itself
 * is never in a QR code nor in an address.
 */

/** `POST` with `{ code }`: the daemon answers with the token, once. With a `device` too: with a key made for it (`PairedDevice`). */
export const PAIR_PATH = "/pair";

/** Without 0/O and 1/I/L: the code is often typed by hand. */
export const PAIRING_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const PAIRING_CODE_LENGTH = 8;

/** What was typed, as the daemon compares it: case, spaces and dashes do not matter. */
export const normalizePairingCode = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const formatPairingCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

export interface PairingOffer {
  code: string;
  expiresAt: number;
  /** HTTPS address of the daemon on the tailnet, null when there is none to give. */
  url: string | null;
  /** Why `url` is null. */
  problem: "no-tailscale" | "not-served" | "funnel" | null;
  /** Port of the daemon, for the command that serves it. */
  port: number;
}
