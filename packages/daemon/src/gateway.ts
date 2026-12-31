import { request } from "node:http";
import { createHmac, generateKeyPairSync, randomBytes, sign, timingSafeEqual, type KeyObject } from "node:crypto";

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

export const LOCAL_PROXY = "http://127.0.0.1:8787";

// No environment proxy, redirects, DNS or user-supplied address on this hop.
function localPost(url: string, options: { headers: Record<string, string>; body: string; signal: AbortSignal }) {
  return new Promise<Response>((resolve, reject) => {
    const req = request(url, { method: "POST", headers: options.headers, signal: options.signal, agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
        if (body.length > 65536) res.destroy(new Error("Oversized proxy reply"));
      });
      res.on("error", reject);
      res.on("end", () => {
        if (res.statusCode !== 200) reject(new Error("Proxy refused"));
        else resolve(new Response(body));
      });
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

/** The private key never leaves this process. Its public key is the ID of the grant in the vault. */
interface Grant { id: string; key: KeyObject; expires: number }

const denied = () => new Error("Local proxy unavailable, expired or over budget");

/**
 * Signs one request, good once and for a minute. Another program may hold the port while the vault is
 * closed: it must not receive anything that lets it spend the grant later.
 */
function authorize({ id, key }: Grant, action: string, body: string) {
  const stamp = [id, Date.now(), randomBytes(16).toString("base64url")].join(".");
  const signature = sign(null, Buffer.from(["yume-vault-1", action, stamp, body].join("\n")), key);
  return `Yume ${stamp}.${signature.toString("base64url")}`;
}

export class TaskGrants {
  private readonly tasks = new Map<string, Grant>();

  private readonly send: typeof localPost;
  constructor(send = localPost) {
    this.send = send;
  }

  async manage(task: string, action: "status" | "pair" | "revoke") {
    const origin = LOCAL_PROXY;
    if (process.env.YUME_LOCAL_PROXY !== "1") return null;
    let grant = this.tasks.get(task);
    if (grant && grant.expires <= Date.now()) {
      this.tasks.delete(task);
      grant = undefined;
    }
    if (action === "revoke" && grant) {
      // Without its key nobody can use the grant any more, even when the vault is closed and cannot be told.
      this.tasks.delete(task);
      if (!(await this.post(grant, task, "revoke")).revoked) throw denied();
      // Another window may have paired the thread again in the meantime.
      grant = this.tasks.get(task);
    }
    if (action === "pair" && !grant) {
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      grant = { id: publicKey.export({ format: "jwk" }).x!, key: privateKey, expires: Date.now() + 900000 };
      this.tasks.set(task, grant);
      const current = grant;
      setTimeout(() => {
        if (this.tasks.get(task) === current) this.tasks.delete(task);
      }, 900000).unref();
    }
    const code = grant ? [task, grant.expires, grant.id].join(".") : null;
    return { origin, code };
  }

  async request(task: string, action: "chat", prompt: string) {
    const grant = this.tasks.get(task);
    if (!grant || process.env.YUME_LOCAL_PROXY !== "1" || grant.expires <= Date.now()) throw denied();
    const { text } = await this.post(grant, task, action, prompt);
    if (typeof text !== "string" || this.tasks.get(task) !== grant) throw denied();
    return text;
  }

  private async post(grant: Grant, task: string, action: "chat" | "revoke", prompt?: string) {
    try {
      const body = JSON.stringify({ task, prompt });
      const response = await this.send(LOCAL_PROXY + "/" + action, {
        signal: AbortSignal.timeout(50000),
        headers: { authorization: authorize(grant, action, body), "content-type": "application/json" },
        body,
      });
      if (response.ok) return await response.json() as { text?: string; revoked?: boolean };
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
