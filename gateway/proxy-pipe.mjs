/** One stdout reader and a FIFO so overlapping admin calls cannot swap replies. */
export class ProxyPipe {
  constructor(child) {
    this.child = child;
    this.buf = "";
    this.waiters = [];
    this.queue = Promise.resolve();
    this.closed = false;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.#onData(chunk));
    child.on("exit", () => this.#failAll(new Error("Proxy unavailable. Check Node.js and port 8787.")));
  }

  #onData(chunk) {
    if (this.closed) return;
    this.buf += chunk;
    while (this.waiters.length) {
      const nl = this.buf.indexOf("\n");
      if (nl < 0) return;
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      const waiter = this.waiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve(line);
    }
  }

  #failAll(err) {
    this.closed = true;
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    this.waiters = [];
  }

  #loseSync() {
    this.#failAll(new Error("Proxy unavailable. Check Node.js and port 8787."));
    try {
      this.child.stdin?.end();
    } catch {
      // The child may already be gone.
    }
    try {
      this.child.kill?.("SIGTERM");
    } catch {
      // The child may already be gone.
    }
  }

  readLine(timeoutMs = 8000) {
    if (this.closed) return Promise.reject(new Error("Proxy unavailable. Check Node.js and port 8787."));
    const nl = this.buf.indexOf("\n");
    if (nl >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      return Promise.resolve(line);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.#loseSync();
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  ask(payload, timeoutMs = 8000) {
    const run = async () => {
      if (this.closed) throw new Error("Proxy unavailable. Check Node.js and port 8787.");
      const pending = this.readLine(timeoutMs);
      this.child.stdin.write(JSON.stringify(payload) + "\n");
      return JSON.parse(await pending);
    };
    const next = this.queue.then(run, run);
    this.queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }
}
