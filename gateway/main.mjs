import { once } from "node:events";
import { createInterface } from "node:readline";
import { gateway } from "./service.mjs";

// Private pipes inherited from the Windows vault. Never echo input or exception details.
const respond = (data) => process.stdout.write(JSON.stringify(data) + "\n");
const input = createInterface({ input: process.stdin, terminal: false });
let service;
try {
  for await (const line of input) {
    if (!service) {
      service = gateway({ path: "grants.sqlite", master: Buffer.from(line, "base64") });
      await once(service.api.listen(8787, "127.0.0.1"), "listening");
      respond({ ok: true });
      continue;
    }
    try {
      const { action, ...data } = JSON.parse(line);
      respond({ ok: true, grants: service.manage(action, data) });
    } catch {
      respond({ ok: false });
    }
  }
} catch {
  respond({ ok: false });
} finally {
  input.close();
  service?.close();
  process.exitCode = 0;
}
