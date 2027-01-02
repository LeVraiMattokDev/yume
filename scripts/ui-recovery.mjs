/** Disconnect between a real demo mutation and its response. Never send these probes to an ordinary service. */
export async function interruptionChecks(page, { check, open, capture, locale, url, runningThread }) {
  await page.evaluate(async () => {
    const { getState } = await import("/src/state/store.ts");
    const { daemon, providers } = getState();
    if (!daemon?.sendReceipts || !daemon.draftPreview || !providers.some((p) => p.id === "mock")) throw new Error("Missing demo service");
  });
  await deliveryProofChecks(page, check);
  await otherWindowDraftChecks(page, check, url, runningThread);
  await recoveryReloadChecks(page, check, runningThread);
  await rewindRaceChecks(page, check, open, locale);
  await lostReplyChecks(page, check, capture);
}

/** Retain one successful WebSocket response. Other frames and requests go through normally. */
async function holdReply(page, target) {
  await page.evaluate(async (target) => {
    const store = await import("/src/state/store.ts");
    const send = WebSocket.prototype.send;
    const held = window.held = { store };
    WebSocket.prototype.send = function (data) {
      const { method, id } = typeof data === "string" ? JSON.parse(data) : {};
      if (method === target) {
        WebSocket.prototype.send = send;
        const receive = this.onmessage;
        this.onmessage = (event) => {
          const frame = JSON.parse(event.data);
          if (frame.t !== "res" || frame.id !== id || !frame.ok) return receive.call(this, event);
          this.onmessage = receive;
          held.release = () => receive.call(this, event);
        };
      }
      return send.call(this, data);
    };
  }, target);
}

async function selectDraft(page, threadId, runningThread) {
  await page.getByRole("navigation").getByRole("button", { name: runningThread }).first().waitFor();
  await page.evaluate(async (id) => {
    const store = await import("/src/state/store.ts");
    await store.selectThread(id);
  }, threadId);
  return page.locator("main [data-composer]");
}

/** Real receipts for the individual sends behind a comparison and a Retry action. */
async function deliveryProofChecks(page, check) {
  const ids = await page.evaluate(async () => {
    const store = await import("/src/state/store.ts");
    const result = [];
    for (const title of ["First recipient", "Second recipient"]) {
      const thread = await store.call("threads.create", { providerId: "mock", mode: "approval-required", model: "cloud", title });
      result.push(thread.id);
    }
    await store.selectThread(result[0]);
    const send = WebSocket.prototype.send;
    const setItem = Storage.prototype.setItem;
    const test = window.delivery = { store, send, setItem, sends: [], receipts: [], full: true };
    Storage.prototype.setItem = function (key, value) {
      if (test.full && key.startsWith("yume.drafts.")) throw new DOMException("Full", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
    WebSocket.prototype.send = function (data) {
      const { method, id, params } = typeof data === "string" ? JSON.parse(data) : {};
      if (method === "threads.receipt") test.receipts.push(params.requestId);
      if (method === "threads.send") {
        test.sends.push(params.requestId);
        if (params.threadId === test.cut) {
          const receive = this.onmessage;
          this.onmessage = (event) => {
            const frame = JSON.parse(event.data);
            if (frame.t !== "res" || frame.id !== id || !frame.ok) return receive.call(this, event);
            this.onmessage = receive;
            test.before = store.getState().connection;
            test.cut = null;
            this.close();
          };
        }
      }
      return send.call(this, data);
    };
    return result;
  });
  const reconnected = () => page.waitForFunction(() => {
    const { before, cut, store } = window.delivery;
    const { connection } = store.getState();
    return !cut && before && connection.state === "open" && connection !== before;
  });
  try {
    const field = page.locator("main [data-composer]");
    await field.fill("Storage is full");
    await field.press("Enter");
    await page.waitForFunction((id) => window.delivery.store.getState().sendErrors[id], ids[0]);
    check(await field.inputValue() === "Storage is full" && await page.evaluate(() => !window.delivery.sends.length),
      "delivery: sent a message without saving its proof");
    await page.evaluate(async (ids) => {
      const t = window.delivery;
      t.full = false;
      t.store.discardDraft(ids[0]);
      const { sendToAll } = await import("/src/state/compare.ts");
      t.key = "cmp_" + ids[0];
      t.store.setComposerDraft(t.key, { text: "One per recipient" });
      t.cut = ids[1];
      await t.store.sendDraft(t.key, "auto", (message, delivery) => sendToAll(ids, message, delivery));
    }, ids);
    await reconnected();
    await page.waitForFunction(() => !window.delivery.store.getState().drafts[window.delivery.key]);
    const comparison = await page.evaluate((ids) => {
      const { store, sends, receipts } = window.delivery;
      return !ids.some((id) => store.getState().drafts[id]) && sends.length === 2 &&
        new Set(sends).size === 2 && sends.every(Boolean) && receipts.includes(sends[1]);
    }, ids);
    check(comparison, "delivery: duplicated a comparison follow-up or failed to verify its second reply");
    await page.evaluate(async (threadId) => {
      const { store } = window.delivery;
      await store.call("threads.interrupt", { threadId });
    }, ids[0]);
    await page.waitForFunction((threadId) => window.delivery.store.getState().threads.find((t) => t.id === threadId)?.status === "idle", ids[0]);
    await page.evaluate(async (threadId) => {
      const t = window.delivery;
      t.message = (await t.store.call("threads.messages", { threadId })).find((m) => m.role === "user");
      t.cut = threadId;
      await t.store.resend(t.message).catch(() => {});
    }, ids[0]);
    await reconnected();
    const retry = await page.evaluate(async () => {
      const { store, message, sends, receipts } = window.delivery;
      await store.resend(message);
      const all = await store.call("threads.messages", { threadId: message.threadId });
      return sends.length === 3 && receipts.includes(sends[2]) && all.filter((m) => m.role === "user").length === 2;
    });
    check(retry, "delivery: a second Retry repeated a turn whose first reply was lost");
  } finally {
    await page.evaluate(async (ids) => {
      const { store, send, setItem } = window.delivery;
      WebSocket.prototype.send = send;
      Storage.prototype.setItem = setItem;
      for (const threadId of ids) await store.call("threads.delete", { threadId });
    }, ids);
  }
}

/** The service has removed the original, but the window closes before displaying the reply. */
async function recoveryReloadChecks(page, check, runningThread) {
  const threadId = await page.evaluate(async () => {
    const store = await import("/src/state/store.ts");
    const { id } = await store.call("threads.create", { providerId: "mock", mode: "approval-required", model: "cloud", title: "Test a sudden reload" });
    await store.selectThread(id);
    for (const text of ["First", "Second"]) {
      store.setComposerDraft(id, { text });
      await store.sendDraft(id);
    }
    store.setComposerDraft(id, { text: "Follow-up" });
    store.flushDrafts();
    return id;
  });
  const recover = async (target, expected) => {
    await holdReply(page, target);
    await page.evaluate(async ({ threadId, target }) => {
      const { store } = window.held;
      if (target === "threads.dequeue") {
        const [queued] = await store.call("threads.queue", { threadId });
        void store.editQueued(threadId, queued);
      } else {
        const first = (await store.call("threads.messages", { threadId })).find((m) => m.role === "user");
        void store.rewindThread(threadId, first.id, false);
      }
    }, { threadId, target });
    await page.waitForFunction(() => window.held.release);
    await page.reload();
    const field = await selectDraft(page, threadId, runningThread);
    const result = await page.evaluate(async (threadId) => {
      const store = await import("/src/state/store.ts");
      const queue = await store.call("threads.queue", { threadId });
      const messages = await store.call("threads.messages", { threadId });
      return { queued: queue.length, users: messages.filter((m) => m.role === "user").length, warning: store.getState().sendErrors[threadId] };
    }, threadId);
    check(!result.queued && result.users === (target === "threads.dequeue" ? 1 : 0), target + ": the original remained in the service");
    check(await field.inputValue() === expected && result.warning, target + ": lost the restored draft or its warning after reload");
  };
  try {
    await recover("threads.dequeue", "Second\n\nFollow-up");
    await page.evaluate(async (threadId) => {
      const store = await import("/src/state/store.ts");
      window.recovery = { store };
      await store.call("threads.interrupt", { threadId });
    }, threadId);
    await page.waitForFunction((id) => window.recovery.store.getState().threads.find((t) => t.id === id)?.status === "idle", threadId);
    await recover("threads.rewind", "First\n\nSecond\n\nFollow-up");
  } finally {
    await page.evaluate(async (threadId) => {
      const { call } = await import("/src/state/store.ts");
      await call("threads.delete", { threadId });
    }, threadId);
  }
}

/** The same computer can have two windows, each with its own view of the same draft. */
async function otherWindowDraftChecks(page, check, url, runningThread) {
  const threadId = await page.evaluate(async () => {
    const store = await import("/src/state/store.ts");
    const { call } = store;
    const thread = await call("threads.create", { providerId: "mock", mode: "approval-required", model: "cloud", title: "Test separate drafts" });
    await store.selectThread(thread.id);
    return thread.id;
  });
  const peer = await page.context().newPage();
  try {
    await peer.goto(url);
    const second = await selectDraft(peer, threadId, runningThread);
    await holdReply(page, "threads.send");
    const first = page.locator("main [data-composer]");
    await first.fill("The first window submitted this");
    await first.press("Enter");
    await page.waitForFunction(() => window.held.release);
    await second.fill("A new draft from the other window");
    await peer.evaluate(async () => (await import("/src/state/store.ts")).flushDrafts());
    await peer.close();
    await page.evaluate(() => window.held.release());
    await page.waitForFunction((id) => !window.held.store.getState().sending[id], threadId);
    check((await first.inputValue()) === "", "drafts: accepted local send left its own text behind");
    await page.reload();
    const reloaded = await selectDraft(page, threadId, runningThread);
    check((await reloaded.inputValue()) === "A new draft from the other window", "drafts: late send acknowledgement erased the other window's draft");
  } finally {
    if (!peer.isClosed()) await peer.close();
    await page.evaluate(async (threadId) => {
      const { call } = await import("/src/state/store.ts");
      await call("threads.delete", { threadId });
    }, threadId);
  }
}

/** Another client finishes a turn while this client waits for the file preview. */
async function rewindRaceChecks(page, check, open, locale) {
  const peer = await open(locale);
  const threadId = await page.evaluate(async () => {
    const store = await import("/src/state/store.ts");
    const { call } = store;
    const thread = await call("threads.create", { providerId: "mock", mode: "full-access", model: "cloud", title: "Test a concurrent rewind" });
    await store.selectThread(thread.id);
    await call("threads.send", { threadId: thread.id, text: "First request" });
    window.rewindRace = { store };
    return thread.id;
  });
  const idle = async (count) => page.waitForFunction(({ threadId, count }) => {
    const s = window.rewindRace.store.getState();
    return s.threads.find((t) => t.id === threadId)?.status === "idle" &&
      s.messages[threadId]?.filter((m) => m.role === "user").length === count;
  }, { threadId, count }, { timeout: 30_000 });
  try {
    await idle(1);
    const initial = await page.evaluate((id) => {
      const test = window.rewindRace;
      test.send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        const { method, id, params } = typeof data === "string" ? JSON.parse(data) : {};
        if (method === "threads.draft") {
          const receive = this.onmessage;
          this.onmessage = (event) => {
            const frame = JSON.parse(event.data);
            if (frame.t !== "res" || frame.id !== id || !frame.ok) return receive.call(this, event);
            this.onmessage = receive;
            test.release = () => receive.call(this, event);
          };
        }
        if (method === "threads.rewind") test.expected = params.expectedLastMessageId;
        return test.send.call(this, data);
      };
      return test.store.getState().messages[id].map((m) => m.id);
    }, threadId);
    const first = page.locator(`[data-message="${initial[0]}"]`);
    await first.locator('button[aria-expanded="false"]').first().click();
    const dialog = first.getByRole("alertdialog");
    await dialog.waitFor();
    await page.waitForTimeout(500);
    await dialog.locator("button").last().click();
    await page.waitForFunction(() => window.rewindRace.release);
    await peer.page.evaluate(async (threadId) => {
      const { call } = await import("/src/state/store.ts");
      await call("threads.send", { threadId, text: "Keep my reply" });
    }, threadId);
    await idle(2);
    await page.evaluate(() => window.rewindRace.release());
    await page.waitForFunction((id) => !window.rewindRace.store.getState().sending[id], threadId);
    const { expected, user, draft } = await page.evaluate(async (threadId) => {
      const { store, expected } = window.rewindRace;
      const messages = await store.call("threads.messages", { threadId });
      return { expected, user: messages.filter((m) => m.role === "user").length, draft: store.getState().drafts[threadId] };
    }, threadId);
    check(expected === initial.at(-1), "rewind: confirmation changed while fetching attachments");
    check(user === 2 && !draft, "rewind: removed a newer turn or copied the refused draft");
  } finally {
    await peer.context.close();
    await page.evaluate(async (threadId) => {
      const { store, send } = window.rewindRace;
      if (send) WebSocket.prototype.send = send;
      await store.call("threads.delete", { threadId });
    }, threadId);
  }
}

/** Cut an authenticated connection after the daemon has accepted a change, before the requester receives its answer. */
async function lostReplyChecks(page, check, capture) {
  const threadId = await page.evaluate(async () => {
    const store = await import("/src/state/store.ts");
    const { call, getState } = store;
    const thread = await call("threads.create", { providerId: "mock", mode: "approval-required", model: "cloud", title: "Test a missing reply" });
    await store.selectThread(thread.id);
    store.setComposerDraft(thread.id, { files: [{ name: "first.txt", mime: "text/plain", size: 1, dataBase64: "WA==" }] });
    const send = WebSocket.prototype.send;
    const test = window.fault = { store, send, sent: 0, cut: "threads.send", lost: [], release: null };
    WebSocket.prototype.send = function (data) {
      const { id, method } = typeof data === "string" ? JSON.parse(data) : {};
      if (method === "threads.send") test.sent++;
      if (method === test.cut || method === "threads.receipt") {
        const receive = this.onmessage;
        this.onmessage = (event) => {
          const frame = JSON.parse(event.data);
          if (frame.t !== "res" || frame.id !== id || !frame.ok) return receive.call(this, event);
          this.onmessage = receive;
          if (method === "threads.receipt") {
            test.release = () => receive.call(this, event);
            return;
          }
          test.lost.push(method);
          test.before = getState().connection;
          test.cut = null;
          this.close();
        };
      }
      return send.call(this, data);
    };
    return thread.id;
  });
  const field = page.locator("main [data-composer]");
  const ready = async (count) => page.waitForFunction((count) => {
    const { store, before, lost } = window.fault;
    const { connection, activeThreadId, sending } = store.getState();
    return lost.length === count && connection.state === "open" && connection !== before && !sending[activeThreadId];
  }, count);
  try {
    await field.fill("Check the draft");
    await field.press("Enter");
    await ready(1);
    await page.waitForFunction(() => window.fault.release !== null);
    check(await field.inputValue() === "Check the draft", "delivery: lost the text before any receipt");
    await field.press("Enter");
    const sends = await page.evaluate(() => {
      window.fault.release();
      return window.fault.sent;
    });
    check(sends === 1, "delivery: retried instead of waiting for confirmation");
    await page.waitForFunction(() => document.querySelector("main [data-composer]")?.value === "");
    const queued = await page.evaluate(async (threadId) => {
      const { store } = window.fault;
      store.setComposerDraft(threadId, { text: "Second", files: [{ name: "check.txt", mime: "text/plain", size: 2, dataBase64: "b2s=" }] });
      await store.sendDraft(threadId);
      return (await store.call("threads.queue", { threadId }))[0];
    }, threadId);
    if (!queued) throw new Error("Missing queued test message");
    await field.fill("Follow-up");
    const retrieve = async (method, messageId) => page.evaluate(async ({ method, threadId, messageId, queued }) => {
      window.fault.cut = method;
      const { store } = window.fault;
      try {
        if (method === "threads.dequeue") await store.editQueued(threadId, queued);
        else await store.rewindThread(threadId, messageId, false);
        return false;
      } catch {
        return Boolean(store.getState().sendErrors[threadId]);
      }
    }, { threadId, method, messageId, queued });
    check(await retrieve("threads.dequeue"), "delivery: a lost dequeue reply had no warning");
    await ready(2);
    const inspect = () => page.evaluate((id) => {
      const s = window.fault.store.getState();
      return { draft: s.drafts[id]?.text, files: s.drafts[id]?.files.map((f) => f.dataBase64), queue: s.queues[id]?.length ?? 0 };
    }, threadId);
    const afterEdit = await inspect();
    check(afterEdit.draft === "Second\n\nFollow-up" && afterEdit.files?.join() === "b2s=" && !afterEdit.queue, "delivery: lost the queued message, its file or the follow-up");
    const first = await page.evaluate(async (threadId) => {
      const { store } = window.fault;
      await store.call("threads.interrupt", { threadId });
      return (await store.call("threads.messages", { threadId })).filter((m) => m.role === "user");
    }, threadId);
    check(first.length === 1, "delivery: repeated the first turn");
    await page.waitForFunction((id) => window.fault.store.getState().threads.find((t) => t.id === id)?.status === "idle", threadId);
    check(await retrieve("threads.rewind", first[0].id), "delivery: a lost rewind reply had no warning");
    await ready(3);
    const afterRewind = await inspect();
    check(afterRewind.draft === "Check the draft\n\nSecond\n\nFollow-up" && afterRewind.files?.join() === "WA==,b2s=", "delivery: lost the rewound message or duplicated an attachment");
  } catch (error) {
    await capture();
    throw error;
  } finally {
    await page.evaluate(async (threadId) => {
      const { store, send } = window.fault;
      WebSocket.prototype.send = send;
      if (store.getState().connection.state === "open") await store.call("threads.delete", { threadId });
    }, threadId);
  }
}
