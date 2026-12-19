import type { PageProbe } from "@yume/protocol";
import { RpcError } from "./errors.ts";

/**
 * Whether a page lets Yume show it in a frame. A browser never tells a page why a frame stayed
 * blank, so the daemon reads the headers itself: X-Frame-Options, or a Content-Security-Policy
 * with frame-ancestors, refuse it. Only headers are read; the body is dropped.
 */
export async function probePage(url: string, timeoutMs = 6000): Promise<PageProbe> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new RpcError("bad_request", "Invalid address");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new RpcError("bad_request", "Only http and https pages");
  try {
    const res = await fetch(parsed, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { accept: "text/html,*/*" } });
    void res.body?.cancel().catch(() => {});
    const refusal = frameRefusal(res.headers);
    return {
      url: res.url || parsed.href,
      status: refusal ? "blocked" : "ok",
      httpStatus: res.status,
      ...(refusal ? { reason: refusal } : {}),
    };
  } catch (err) {
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    const reason = cause?.code ?? cause?.message ?? (err instanceof Error ? err.message : String(err));
    return { url: parsed.href, status: "unreachable", reason: (err as Error)?.name === "TimeoutError" ? "timeout" : reason };
  }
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
