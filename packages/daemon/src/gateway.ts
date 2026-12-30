import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const GRANT_HEADER = "x-yume-task-proof";

// The ordinary MCP bearer is shared. A caller-supplied thread ID alone cannot authorize spending.
const signingKey = randomBytes(32);
export function taskProof(task: string) {
  return createHmac("sha256", signingKey).update(task).digest("base64url");
}

export function validProof(task: string, header: unknown) {
  return typeof header === "string" && /^[\w-]{43}$/.test(header) &&
    timingSafeEqual(Buffer.from(taskProof(task)), Buffer.from(header));
}

export function gatewayOrigin() {
  const raw = process.env.YUME_GATEWAY_ORIGIN;
  if (!raw) return null;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.origin !== raw) throw new Error("Invalid gateway origin");
  return url.origin;
}

export class TaskGrants {
  private readonly tasks = new Map<string, { token: string; expires: number }>();

  private readonly send: typeof fetch;
  constructor(send = fetch) {
    this.send = send;
  }

  async manage(task: string, action: "status" | "pair" | "revoke") {
    const origin = gatewayOrigin();
    if (!origin) return null;
    let grant = this.tasks.get(task);
    if (grant && grant.expires <= Date.now()) {
      this.tasks.delete(task);
      grant = undefined;
    }
    if (action === "revoke" && grant) {
      await this.request(task, "revoke");
      if (this.tasks.get(task) === grant) this.tasks.delete(task);
      grant = undefined;
    }
    if (action === "pair" && !grant) {
      grant = { token: randomBytes(32).toString("base64url"), expires: Date.now() + 900000 };
      this.tasks.set(task, grant);
      const current = grant;
      setTimeout(() => {
        if (this.tasks.get(task) === current) this.tasks.delete(task);
      }, 900000).unref();
    }
    const code = grant ? [task, grant.expires, createHash("sha256").update(grant.token).digest("base64url")].join(".") : null;
    return { origin, code };
  }

  async request(task: string, action: "chat" | "revoke", prompt?: string) {
    const grant = this.tasks.get(task);
    const origin = gatewayOrigin();
    const denied = () => new Error("Gateway unavailable, expired or over budget");
    if (!grant || !origin || grant.expires <= Date.now()) throw denied();
    try {
      const response = await this.send(origin + "/" + action, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(50000),
        headers: { authorization: "Bearer " + grant.token, "content-type": "application/json" },
        body: JSON.stringify({ task, prompt }),
      });
      if (!response.ok) throw denied();
      const result = await response.json() as { text?: string; revoked?: boolean };
      if (action === "revoke" && result.revoked) return "";
      if (action === "chat" && typeof result.text === "string" && !result.text.includes(grant.token)) return result.text;
    } catch {
      // Never surface upstream details, headers or bodies.
    }
    throw denied();
  }
}

// One table per daemon store, shared by its owner RPC and thread-specific MCP sessions.
const tables = new WeakMap<object, TaskGrants>();
export function grantsFor(store: object) {
  if (!tables.has(store)) tables.set(store, new TaskGrants());
  return tables.get(store)!;
}
