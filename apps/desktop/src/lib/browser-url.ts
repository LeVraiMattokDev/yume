/** Hosts that are this machine or the local network: typed without a scheme, they open over http. */
const LOCAL_HOST = /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\]|[^/:?#\s]+\.(?:local|localhost|test|internal))(?=[:/?#]|$)/i;

/**
 * What the address bar accepts, as a full URL, or null.
 * Only http and https: `file:`, `javascript:` and the like are refused. A bare port
 * (`5173`, `:5173`) means localhost; a host without a scheme gets https, or http when local.
 */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  let candidate = text;
  if (/^\d{2,5}$/.test(text)) candidate = `http://localhost:${text}`;
  else if (/^:\d{2,5}(?:[/?#]|$)/.test(text)) candidate = `http://localhost${text}`;
  else if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) {
    // A scheme without slashes (mailto:, javascript:) is not an address; host:port is.
    if (/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^:/?#]+:\d/.test(text)) return null;
    if (LOCAL_HOST.test(text)) candidate = `http://${text}`;
    else if (/^[^/:?#]+\.[a-z\d-]{2,}(?=[:/?#]|$)/i.test(text)) candidate = `https://${text}`;
    else return null;
  }
  try {
    const url = new URL(candidate);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return null;
    // What a server that listens everywhere prints: nothing answers there on Windows.
    if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "localhost";
    return url.href;
  } catch {
    return null;
  }
}

/** The URL as shown in the bar: without the trailing slash of a bare host. */
export function displayUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname === "/" && !u.search && !u.hash ? `${u.protocol}//${u.host}` : url;
  } catch {
    return url;
  }
}

const LOOPBACK = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])$/i;

/** Whether the address points at the machine that opens it (a dev server, say). */
export function isLoopback(url: string): boolean {
  try {
    return LOOPBACK.test(new URL(url).hostname);
  } catch {
    return false;
  }
}
