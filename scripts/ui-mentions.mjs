/** File completions while editing a sentence, switching folders and reconnecting. */
export async function mentionChecks(page, check) {
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  const field = page.locator("main [data-composer]");
  await field.waitFor();
  await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    const send = WebSocket.prototype.send;
    const mock = window.mentions = {
      waiting: [], writes: [], reads: [], reconnect: () => set({ connection: { ...getState().connection } }),
    };
    const entry = (path, kind = "file") => ({ name: path.split("/").at(-1), path, kind });
    WebSocket.prototype.send = function (data) {
      const { id, method, params } = typeof data === "string" ? JSON.parse(data) : {};
      const respond = (result) => queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({ t: "res", id, ok: true, result }),
      })));
      if (["threads.send", "threads.create", "bakus.send", "bakus.ask"].includes(method)) {
        mock.writes.push(method);
        return;
      }
      if (method === "files.list") {
        const { path } = params;
        mock.reads.push(path);
        const entries = path === "" ? [entry("my folder", "dir"), entry("Momo")] :
          path === "my folder" ? [entry("my folder/report draft.md")] : [];
        return respond({ path, entries, truncated: false });
      }
      if (method === "files.find") {
        const { query } = params;
        if (query === "old/rep") return respond([entry("old/report.txt")]);
        if (query === "new/rep") {
          mock.waiting.push((path) => respond([entry(path)]));
          return;
        }
        return respond([]);
      }
      return send.call(this, data);
    };
  });

  const option = page.locator("main ul[role=listbox] [role=option]");
  const folder = option.filter({ hasText: "my folder/" });
  await field.fill("Read  then explain");
  await field.press("Home");
  for (let i = 0; i < 5; i++) await field.press("ArrowRight");
  await field.pressSequentially("@my");
  await folder.waitFor();
  await field.press("Enter");
  await option.filter({ hasText: "report draft.md" }).waitFor();
  check(await field.inputValue() === 'Read @"my folder/" then explain', "mentions: folder broke the sentence or its quotes");
  await field.pressSequentially("report");
  await field.press("Tab");
  check(await field.inputValue() === 'Read @"my folder/report draft.md" then explain', "mentions: missing folder or duplicated tail");
  check(await field.evaluate((el) => el.selectionStart === el.value.indexOf("then")), "mentions: did not return to the sentence");
  check(await page.evaluate(() => window.mentions.reads.filter((x) => x === "my folder").length === 1), "mentions: reloaded the folder on every letter");
  await field.fill("@Momo");
  // Both the demo Baku and the file must be present before choosing the file.
  await option.filter({ hasText: "Momo" }).nth(1).click();
  check(await field.inputValue() === '@"Momo" ', "mentions: a file at the start became a recipient");

  await field.fill("Inspect @old/rep");
  await option.filter({ hasText: "report.txt" }).waitFor();
  await field.fill("Inspect @new/rep");
  await page.waitForFunction(() => window.mentions.waiting.length === 1);
  check(!await option.count(), "mentions: an old folder offered its file in the new one");
  await field.press("Enter");
  check(await field.inputValue() === "Inspect @new/rep", "mentions: Enter changed the pending query");
  await page.evaluate(() => window.mentions.reconnect());
  await page.waitForFunction(() => window.mentions.waiting.length === 2);
  await page.evaluate(() => window.mentions.waiting[0]("new/report-before.txt"));
  await page.waitForTimeout(100);
  check(!await option.count(), "mentions: a result from the old connection appeared");
  await page.evaluate(() => window.mentions.waiting[1]("new/report-now.txt"));
  await option.filter({ hasText: "report-now.txt" }).waitFor();
  await field.press("Shift+Tab");
  check(await field.inputValue() === "Inspect @new/rep", "mentions: Shift+Tab chose a file");
  await field.focus();
  await field.press("Enter");
  check(await field.inputValue() === "Inspect @new/report-now.txt ", "mentions: did not choose the current result");
  check(await page.evaluate(() => !window.mentions.writes.length), "mentions: search sent a message");
}
