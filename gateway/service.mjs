import { createCipheriv, createDecipheriv, createPublicKey, randomBytes, verify } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";

const MODEL = "gpt-4.1-mini-2025-04-14";
const ENDPOINT = "https://api.openai.com/v1/chat/completions";
// Units are tenths of a microdollar. Reserve the full context at uncached
// input price plus the enforced output limit before any network operation.
const CENT = 100000;
const MAX_INPUT = 1047576;
const MAX_OUTPUT = 1024;
const reserve = MAX_INPUT * 4 + MAX_OUTPUT * 16;
// A signed request is good once, within this delay. Both processes share the clock of the PC.
const FRESH = 60000;
const valid = (condition) => { if (!condition) throw new Error("Rejected"); };

// The ID of a grant is the Ed25519 public key of the task: the code to copy holds no secret, and
// whoever listens on the port in place of the vault receives nothing it could spend.
const publicKey = (id) => createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: id }, format: "jwk" });

function seal(master, aad, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", master, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()]);
}

function open(master, aad, blob) {
  valid(blob.length > 28);
  const decipher = createDecipheriv("aes-256-gcm", master, blob.slice(0, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(blob.slice(-16));
  return Buffer.concat([decipher.update(blob.slice(12, -16)), decipher.final()]).toString();
}

export function gateway({ path, master, send = fetch, now = Date.now }) {
  valid(Buffer.isBuffer(master) && master.length === 32);
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS grants (
      id TEXT PRIMARY KEY, task TEXT NOT NULL, expires INTEGER NOT NULL,
      budget INTEGER NOT NULL, remaining INTEGER NOT NULL, secret BLOB
    ) STRICT;
    CREATE TABLE IF NOT EXISTS seen (request TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;`);
  const prune = () => {
    db.prepare("DELETE FROM grants WHERE expires <= ?").run(now());
    db.prepare("DELETE FROM seen WHERE at <= ?").run(now() - FRESH);
  };
  prune();
  const timer = setInterval(prune, 30000).unref();
  const revoke = (id) => db.prepare("UPDATE grants SET secret=NULL WHERE id=?").run(id);

  function manage(action, data) {
    prune();
    if (action === "/grant") {
      const { code, cents, key } = data;
      valid(typeof code === "string" && /^thr_[\w-]{1,120}\.\d{13}\.[\w-]{43}$/.test(code));
      const [task, time, id] = code.split(".");
      publicKey(id);
      const expires = Number(time);
      valid(expires > now() && expires <= now() + 900000);
      valid(Number.isSafeInteger(cents) && cents >= 43 && cents <= 10000);
      valid(typeof key === "string" && /^sk-[\w-]{16,512}$/.test(key));
      const budget = cents * CENT;
      const secret = seal(master, code + "." + budget, key);
      // Keep revoked rows until expiration so the same code cannot be reused.
      db.prepare("INSERT INTO grants VALUES (?,?,?,?,?,?)").run(id, task, expires, budget, budget, secret);
    } else if (action === "/revoke") {
      valid(typeof data.id === "string");
      revoke(data.id);
    } else valid(action === "/list");
    return db.prepare("SELECT id, task, expires, budget, remaining FROM grants WHERE secret IS NOT NULL").all();
  }

  async function use(action, authorization, body) {
    const [, stamp, id, time, signature] =
      /^Yume (([\w-]{43})\.(\d{13})\.[\w-]{22})\.([\w-]{86})$/.exec(authorization) ?? [];
    valid(stamp && Math.abs(now() - Number(time)) < FRESH);
    const grant = db.prepare("SELECT * FROM grants WHERE id=? AND expires>? AND secret IS NOT NULL").get(id, now());
    valid(grant && verify(null, Buffer.concat([Buffer.from(["yume-vault-1", action.slice(1), stamp, ""].join("\n")), body]),
      publicKey(id), Buffer.from(signature, "base64url")));
    const data = JSON.parse(body.toString());
    valid(data.task === grant.task);
    // On disk, so that a restart of the vault does not let an old request through. Fails when already there.
    db.prepare("INSERT INTO seen VALUES (?,?)").run(stamp, Number(time));
    if (action === "/revoke") {
      revoke(id);
      return { revoked: true };
    }
    valid(action === "/chat" && Object.keys(data).length === 2 && typeof data.prompt === "string" &&
      data.prompt.trim() && data.prompt.length <= 8192);
    const aad = [grant.task, grant.expires, id, grant.budget].join(".");
    const key = open(master, aad, grant.secret);
    // Atomic even for overlapping requests. Ambiguous errors retain the reservation.
    valid(db.prepare(`UPDATE grants SET remaining=remaining-? WHERE id=? AND remaining>=?
      AND secret IS NOT NULL AND expires>?`).run(reserve, id, reserve, now()).changes === 1);
    const response = await send(ENDPOINT, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(45000),
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content: data.prompt }],
        store: false, service_tier: "default", max_completion_tokens: MAX_OUTPUT }),
    });
    valid(response.ok);
    const result = await response.json();
    const { prompt_tokens: input, completion_tokens: output } = result.usage;
    valid(result.model === MODEL && Number.isSafeInteger(input) && input > 0 && input <= MAX_INPUT &&
      Number.isSafeInteger(output) && output >= 0 && output <= MAX_OUTPUT);
    const refund = reserve - input * 4 - output * 16;
    valid(db.prepare("UPDATE grants SET remaining=remaining+? WHERE id=? AND secret IS NOT NULL AND expires>?")
      .run(refund, id, now()).changes === 1);
    const text = result.choices[0].message.content;
    valid(typeof text === "string" && !text.includes(key));
    return { text };
  }

  // Only the desktop vault process can issue a grant. No HTTP administration.
  const api = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    try {
      valid(req.socket.remoteAddress === "127.0.0.1" && !req.headers.origin &&
        req.headers.host === "127.0.0.1:" + req.socket.localPort);
      valid(req.method === "POST" && ["/chat", "/revoke"].includes(req.url) &&
        req.headers["content-type"] === "application/json");
      const { authorization } = req.headers;
      valid(authorization);
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        valid(size <= 65536);
        chunks.push(chunk);
      }
      res.end(JSON.stringify(await use(req.url, authorization, Buffer.concat(chunks))));
    } catch {
      res.writeHead(403).end('{"error":"denied"}');
    }
  });
  return { api, manage, close() { clearInterval(timer); api.close(); db.close(); master.fill(0); } };
}
