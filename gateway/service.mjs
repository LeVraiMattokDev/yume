import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const MODEL = "gpt-4.1-mini-2025-04-14";
const ENDPOINT = "https://api.openai.com/v1/chat/completions";
// Units are tenths of a microdollar. Reserve the full context at uncached
// input price plus the enforced output limit before any network operation.
const CENT = 100000;
const MAX_INPUT = 1047576;
const MAX_OUTPUT = 1024;
const reserve = MAX_INPUT * 4 + MAX_OUTPUT * 16;
const hash = (value) => createHash("sha256").update(value).digest();
const encode = (value) => Buffer.from(value).toString("base64url");
const valid = (condition) => { if (!condition) throw new Error("Rejected"); };

function seal(master, aad, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", master, iv);
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()]);
}

function open(master, aad, blob) {
  const decipher = createDecipheriv("aes-256-gcm", master, blob.slice(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(blob.slice(-16));
  return Buffer.concat([decipher.update(blob.slice(12, -16)), decipher.final()]).toString();
}

export function gateway({ path, master, admin, send = fetch, now = Date.now }) {
  valid(master.length === 32 && /^[\w-]{43}$/.test(admin) && admin !== encode(master));
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS grants (
      id TEXT PRIMARY KEY, task TEXT NOT NULL, expires INTEGER NOT NULL,
      budget INTEGER NOT NULL, remaining INTEGER NOT NULL, secret BLOB
    ) STRICT;`);
  const prune = () => db.prepare("DELETE FROM grants WHERE expires <= ?").run(now());
  prune();
  const timer = setInterval(prune, 30000).unref();
  const revoke = (id) => db.prepare("UPDATE grants SET secret=NULL WHERE id=?").run(id);

  function manage(action, data) {
    prune();
    if (action === "/grant") {
      const { code, cents, key } = data;
      valid(typeof code === "string" && /^thr_[\w-]{1,120}\.\d{13}\.[\w-]{43}$/.test(code));
      const [task, time, id] = code.split(".");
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

  async function use(action, token, data) {
    valid(/^[\w-]{43}$/.test(token));
    const id = encode(hash(token));
    const grant = db.prepare("SELECT * FROM grants WHERE id=? AND expires>? AND secret IS NOT NULL").get(id, now());
    valid(grant && data.task === grant.task);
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
    valid(typeof text === "string" && !text.includes(key) && !text.includes(token));
    return { text };
  }

  function listener(privateOnly) {
    return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", "application/json");
      try {
        if (privateOnly) {
          valid(req.headers.host === "127.0.0.1:8788");
          if (req.method === "GET" && ["/", "/admin.js"].includes(req.url)) {
            const js = req.url === "/admin.js";
            res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
            res.setHeader("Content-Type", js ? "text/javascript" : "text/html; charset=utf-8");
            return res.end(readFileSync(new URL(js ? "admin.js" : "admin.html", import.meta.url)));
          }
        }
        valid(req.method === "POST" && req.headers["content-type"] === "application/json");
        const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
        valid(token && (!privateOnly || timingSafeEqual(hash(admin), hash(token))));
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          valid(size <= 65536);
          chunks.push(chunk);
        }
        const data = JSON.parse(Buffer.concat(chunks).toString());
        const result = privateOnly ? manage(req.url, data) : await use(req.url, token, data);
        res.end(JSON.stringify(result));
      } catch {
        res.writeHead(403).end('{"error":"denied"}');
      }
    });
  }
  const api = listener(false);
  const control = listener(true);
  return { api, control, close() { clearInterval(timer); api.close(); control.close(); db.close(); } };
}
