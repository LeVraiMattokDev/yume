import { randomInt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { normalizePairingCode, PAIRING_ALPHABET, PAIRING_CODE_LENGTH } from "@yume/protocol";

/** Time to add the app to the home screen and type the code. */
export const PAIRING_TTL_MS = 10 * 60_000;
/** Wrong codes before the offer is withdrawn. */
export const PAIRING_TRIES = 5;

/**
 * The one code a phone can join with: asked by a connected client, good once, for a few minutes.
 * It lives in memory only, and a new one replaces it.
 */
export class Pairing {
  private offer: { code: Buffer; expiresAt: number; tries: number } | null = null;

  constructor(private now = Date.now) {}

  start(): { code: string; expiresAt: number } {
    const code = Array.from({ length: PAIRING_CODE_LENGTH }, () => PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]).join("");
    const expiresAt = this.now() + PAIRING_TTL_MS;
    this.offer = { code: Buffer.from(code), expiresAt, tries: 0 };
    return { code, expiresAt };
  }

  claim(given: string): boolean {
    const offer = this.offer;
    if (!offer || this.now() > offer.expiresAt) return false;
    const code = Buffer.from(normalizePairingCode(given));
    const right = code.length === offer.code.length && timingSafeEqual(code, offer.code);
    if (right || ++offer.tries >= PAIRING_TRIES) this.offer = null;
    return right;
  }
}

const MAX_BODY = 256;

/** `POST /pair`: the token for a right code. */
export function handlePair(req: IncomingMessage, res: ServerResponse, pairing: Pairing, token: string) {
  const reply = (status: number, body: object) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
  if (req.method !== "POST") return reply(405, { error: "method" });
  // A page of another site cannot send this type without a preflight, which is never answered.
  if (!req.headers["content-type"]?.startsWith("application/json")) return reply(415, { error: "type" });

  let body = "";
  req.setEncoding("utf8");
  req.on("data", (chunk: string) => {
    body += chunk;
    if (body.length > MAX_BODY) req.destroy();
  });
  req.on("end", () => {
    let code: unknown;
    try {
      code = (JSON.parse(body) as { code?: unknown } | null)?.code;
    } catch {
      return reply(400, { error: "body" });
    }
    if (typeof code !== "string" || !pairing.claim(code)) return reply(403, { error: "code" });
    reply(200, { token });
  });
}
