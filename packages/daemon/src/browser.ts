import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { type IncomingHttpHeaders, type IncomingMessage, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import type { PageProbe } from "@yume/protocol";
import { RpcError } from "./errors.ts";

/**
 * Which addresses the page check may reach.
 * - local: the daemon runs on the user's own computer, where the page opens too, so loopback
 *   (a dev server) and the local network are fine;
 * - remote: the daemon runs on another machine, often in a cloud, so only public addresses are:
 *   a check must never become a way to read that machine's private services.
 * Link-local addresses (cloud metadata lives at 169.254.169.254), unspecified, multicast and
 * reserved ranges are refused by both.
 */
export type ProbePolicy = "local" | "remote";

/** Redirects followed at most; each hop goes through the same checks. */
export const MAX_REDIRECTS = 5;

/** IPv4 range, also as reached through NAT64 (64:ff9b::/96), where the IPv6 address embeds it. */
function deny(list: BlockList, v4: string, prefix: number) {
  list.addSubnet(v4, prefix, "ipv4");
  const [a = 0, b = 0, c = 0, d = 0] = v4.split(".").map(Number);
  list.addSubnet(`64:ff9b::${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`, 96 + prefix, "ipv6");
}

const NEVER = new BlockList();
deny(NEVER, "0.0.0.0", 8); // "this network", unspecified
deny(NEVER, "169.254.0.0", 16); // link-local: cloud metadata
deny(NEVER, "100.100.100.200", 32); // Alibaba Cloud metadata
deny(NEVER, "192.0.0.0", 24); // protocol assignments (Oracle Cloud metadata at 192.0.0.192)
deny(NEVER, "224.0.0.0", 4); // multicast
deny(NEVER, "240.0.0.0", 4); // reserved, broadcast
NEVER.addAddress("::", "ipv6");
NEVER.addSubnet("fe80::", 10, "ipv6"); // link-local
NEVER.addAddress("fd00:ec2::254", "ipv6"); // AWS metadata over IPv6
NEVER.addSubnet("ff00::", 8, "ipv6"); // multicast

const PRIVATE = new BlockList();
deny(PRIVATE, "127.0.0.0", 8); // loopback
deny(PRIVATE, "10.0.0.0", 8);
deny(PRIVATE, "172.16.0.0", 12);
deny(PRIVATE, "192.168.0.0", 16);
deny(PRIVATE, "100.64.0.0", 10); // carrier-grade NAT, Tailscale
deny(PRIVATE, "198.18.0.0", 15); // benchmarking
PRIVATE.addAddress("::1", "ipv6");
PRIVATE.addSubnet("fc00::", 7, "ipv6"); // unique local
PRIVATE.addSubnet("fec0::", 10, "ipv6"); // old site-local

/** Whether the check may connect to this IP address (IPv4-mapped IPv6 counts as its IPv4). */
export function addressAllowed(address: string, policy: ProbePolicy): boolean {
  const family = isIP(address);
  if (!family) return false;
  const type = family === 6 ? "ipv6" : "ipv4";
  if (NEVER.check(address, type)) return false;
  return policy === "local" || !PRIVATE.check(address, type);
}

const refused = () => new RpcError("bad_request", "Address not allowed");

/** DNS answers are checked before connecting, every one of them: a name cannot lead to a refused address. */
function guardedLookup(policy: ProbePolicy): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
      if (err) return callback(err, "", 0);
      if (!addresses.length || addresses.some((a) => !addressAllowed(a.address, policy))) {
        return callback(Object.assign(new Error("Address not allowed"), { code: "EREFUSEDADDRESS" }), "", 0);
      }
      if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

function parse(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new RpcError("bad_request", "Invalid address");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new RpcError("bad_request", "Only http and https pages");
  return parsed;
}

/**
 * Whether a page lets Yume show it in a frame. A browser never tells a page why a frame stayed
 * blank, so the daemon reads the headers itself: X-Frame-Options, or a Content-Security-Policy
 * with frame-ancestors, refuse it. Only headers are read; the body is dropped.
 *
 * Redirects are followed by hand, at most MAX_REDIRECTS, and every hop is checked against the
 * policy: its literal IP, or each address its name resolves to, right before connecting. A
 * refused address answers a bad_request error (the app then shows the page without the check).
 */
export async function probePage(url: string, { policy = "remote", timeoutMs = 6000 }: { policy?: ProbePolicy; timeoutMs?: number } = {}): Promise<PageProbe> {
  let current = parse(url);
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; ; hop++) {
    const host = current.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !addressAllowed(host, policy)) throw refused();
    let res: IncomingMessage;
    try {
      res = await get(current, policy, signal);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EREFUSEDADDRESS") throw refused();
      if (signal.aborted) return { url: current.href, status: "unreachable", reason: "timeout" };
      const reason = (err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.message : String(err));
      return { url: current.href, status: "unreachable", reason };
    }
    res.destroy();
    const status = res.statusCode ?? 0;
    const location = header(res.headers, "location");
    if (status >= 300 && status < 400 && status !== 304 && location) {
      if (hop >= MAX_REDIRECTS) return { url: current.href, status: "unreachable", httpStatus: status, reason: "too many redirects" };
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return { url: current.href, status: "unreachable", httpStatus: status, reason: "bad redirect" };
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") return { url: current.href, status: "unreachable", httpStatus: status, reason: "bad redirect" };
      current = next;
      continue;
    }
    const headers = new Headers();
    for (const name of ["x-frame-options", "content-security-policy"]) {
      const value = header(res.headers, name);
      if (value !== undefined) headers.set(name, value);
    }
    const refusal = frameRefusal(headers);
    return { url: current.href, status: refusal ? "blocked" : "ok", httpStatus: status, ...(refusal ? { reason: refusal } : {}) };
  }
}

function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value.join(", ") : value;
}

/** One GET, answered as soon as the headers arrive; no pooled connection, no proxy. */
function get(url: URL, policy: ProbePolicy, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(url, { method: "GET", agent: false, lookup: guardedLookup(policy), signal, headers: { accept: "text/html,*/*" } }, resolve);
    req.on("error", reject);
    req.end();
  });
}

/** The header that forbids framing, as "name: value", or null when framing is allowed. */
export function frameRefusal(headers: Headers): string | null {
  const xfo = headers.get("x-frame-options")?.trim();
  // DENY, SAMEORIGIN (Yume is never the same origin) and the old ALLOW-FROM all refuse.
  if (xfo && /^(deny|sameorigin|allow-from)\b/i.test(xfo)) return `x-frame-options: ${xfo}`;
  for (const csp of (headers.get("content-security-policy") ?? "").split(",")) {
    for (const directive of csp.split(";")) {
      const [name, ...sources] = directive.trim().split(/\s+/);
      if (name?.toLowerCase() !== "frame-ancestors") continue;
      if (!sources.includes("*")) return `content-security-policy: frame-ancestors ${sources.join(" ") || "'none'"}`;
    }
  }
  return null;
}
