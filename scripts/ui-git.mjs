/** Drive the real Changes panel against changing revisions. No write can reach Git or a remote. */
export async function gitConfirmationChecks(page, check) {
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  await page.locator("[data-git-branch]").waitFor();
  await page.evaluate(async () => {
    const { getState, refreshGit } = await import("/src/state/store.ts");
    const { threads } = getState();
    const { id: threadId, worktree } = threads.find((t) => t.title === "xterm.js terminal panel");
    await refreshGit(threadId);
    const status = { ...getState().git[threadId], revision: "a".repeat(64) };
    const branch = { branch: worktree.branch, base: worktree.baseRef, ahead: 1, head: "1".repeat(40), baseHead: "2".repeat(40), files: [] };
    const send = WebSocket.prototype.send;
    const writes = [];
    window.review = { status, branch, writes, refresh: () => refreshGit(threadId), delayed: [] };
    WebSocket.prototype.send = function (data) {
      const { id, method, params } = typeof data === "string" ? JSON.parse(data) : {};
      const respond = (reply) => queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({ t: "res", id, ...reply }),
      })));
      if (["git.commit", "git.discard", "git.discardAll", "git.merge", "git.pullRequest"].includes(method)) {
        writes.push({ method, params });
        return respond({ ok: false, error: { code: "conflict", message: "Review changed on the computer" } });
      }
      if (params?.threadId === threadId) {
        if (method === "git.status") return respond({ ok: true, result: { ...status, at: ++status.at } });
        if (method === "git.branch") {
          const reply = () => respond({ ok: true, result: branch });
          if (window.review.delayed) return window.review.delayed.push(reply);
          return reply();
        }
      }
      return send.call(this, data);
    };
    await refreshGit(threadId);
  });
  await page.keyboard.press("Control+Shift+g");
  // A slow branch read must still complete if another status poll comes in first.
  const list = page.locator(".git-review [role=listbox]");
  await list.waitFor();
  await page.waitForFunction(() => window.review.delayed.length);
  check(await list.getAttribute("aria-busy") === "true", "Git: file list appeared complete before the branch arrived");
  await page.evaluate(async () => {
    await window.review.refresh();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  check(await page.evaluate(() => window.review.delayed.length === 1), "Git: a poll started a second branch read during the first");
  await page.evaluate(() => window.review.delayed.shift()());
  await page.waitForFunction(() => window.review.delayed.length);
  check(await list.getAttribute("aria-busy") === "false", "Git: polling hid the first branch result");
  await page.evaluate(() => {
    const pending = window.review.delayed;
    window.review.delayed = null;
    for (const reply of pending) reply();
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const discard = button("Discard changes to this file");
  const merge = page.getByRole("button", { name: /^Merge into / });
  const question = page.getByRole("alertdialog");
  const submit = async (trigger, label, method) => {
    await trigger.click();
    await question.waitFor();
    await page.waitForTimeout(425);
    await question.getByRole("button", { name: label }).click();
    await question.waitFor({ state: "hidden" });
    const request = await page.evaluate(() => window.review.writes.pop());
    check(request?.method === method, "Git: wrong confirmation for " + label);
    return request.params;
  };
  await discard.click();
  await question.waitFor();
  check((await question.innerText()).includes("apps/desktop/"), "Git: the discard question did not identify the folder");
  await page.evaluate(() => window.review.refresh());
  check(await question.isVisible(), "Git: a poll with no changes cancelled a confirmation");
  await page.evaluate(() => {
    window.review.status.revision = "b".repeat(64);
    return window.review.refresh();
  });
  await question.waitFor({ state: "hidden" });
  check(await page.getByText("Changes updated.", { exact: false }).isVisible(), "Git: silently cancelled a stale discard");
  for (const [trigger, label, method] of [[discard, "Discard", "git.discard"], [button("Undo all"), "Undo all", "git.discardAll"]]) {
    const params = await submit(trigger, label, method);
    check(params.expectedRevision === "b".repeat(64), "Git: missing revision in " + method);
  }

  const open = button("Commit…");
  const field = page.locator("form input:not([type=checkbox])");
  await open.click();
  await field.fill("Keep this message");
  await page.evaluate(() => {
    window.review.status.revision = "c".repeat(64);
    return window.review.refresh();
  });
  await field.waitFor({ state: "hidden" });
  await open.click();
  check(await field.inputValue() === "Keep this message", "Git: a stale commit lost its draft");
  await page.locator("form button[type=submit]").click();
  await page.waitForFunction(() => window.review.writes.some((w) => w.method === "git.commit"));
  check(await page.evaluate(() => window.review.writes.pop().params.expectedRevision === "c".repeat(64)), "Git: commit missed the current revision");
  await button("Discard commit draft").click();
  await open.click();
  check(await field.inputValue() === "", "Git: discarded draft returned");
  await field.press("Escape");

  await page.evaluate(() => {
    window.review.status.files = [];
    return window.review.refresh();
  });
  for (const key of ["head", "baseHead"]) {
    await merge.click();
    await question.waitFor();
    await page.evaluate((name) => {
      window.review.branch[name] = (name === "head" ? "3" : "4").repeat(40);
      return window.review.refresh();
    }, key);
    await question.waitFor({ state: "hidden" });
    check(await page.evaluate(() => !window.review.writes.length), "Git: sent an unconfirmed action after " + key + " moved");
  }
  const { expected } = await submit(merge, "Merge", "git.merge");
  check(expected?.head === "3".repeat(40) && expected.baseHead === "4".repeat(40), "Git: did not bind the merge to both commits");
  const { expectedHead } = await submit(button("Create PR"), "Create PR", "git.pullRequest");
  check(expectedHead === "3".repeat(40), "Git: did not bind the push to its reviewed commit");
  await merge.click();
  await question.waitFor();
  await page.evaluate(() => {
    window.review.status.branch = "experiment";
    return window.review.refresh();
  });
  await question.waitFor({ state: "hidden" });
  check(!await merge.isVisible() && !await button("Create PR").isVisible(), "Git: offered to merge the thread branch while on another branch");
  check(await page.getByText("Switch back to", { exact: false }).isVisible(), "Git: failed to explain which branch to switch back to");
}
