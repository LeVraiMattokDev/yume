/**
 * Proof of knowing the daemon's token without showing it: HMAC-SHA256 of a message, in hexadecimal.
 * Any program can take the port of a daemon that is down, so the daemon signs first, then the client.
 */
export async function proofOf(token: string, message: string): Promise<string> {
  const { subtle } = globalThis.crypto;
  const encode = (text: string) => new TextEncoder().encode(text);
  const key = await subtle.importKey("raw", encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await subtle.sign("HMAC", key, encode(message))));
}

export const newNonce = () => hex(globalThis.crypto.getRandomValues(new Uint8Array(32)));

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
