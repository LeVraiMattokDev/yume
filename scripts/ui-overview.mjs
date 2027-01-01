import { BRANCH_THREAD, openBranchThread } from "./demo-branch.mjs";

/** The Overview of a branch with a pull request, in its narrowest column: it fits, folds, opens patches and only drafts a request. */
export async function overviewChecks(open, check) {
  for (const locale of ["en", "fr", "de", "es"]) {
    const tag = `overview ${locale}`;
    const { context, page } = await open(locale);
    await page.evaluate(() => localStorage.setItem("yume.toolsWidth", "320"));
    await page.reload();
    await page.getByRole("navigation").first().waitFor();
    if (locale === "en") {
      await page.waitForFunction(() => document.querySelectorAll("nav button").length > 3);
      await openBranchThread(page);
    } else await page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${BRANCH_THREAD}`) }).first().click();

    const overview = page.locator("[data-overview]");
    await page.keyboard.press("Control+Alt+b");
    await overview.getByText("#128").waitFor();
    const section = (id) => overview.locator(`[data-section="${id}"]`);
    check(await overview.locator("[data-section]").count() === 5, `${tag}: a section is missing`);
    const wide = await overview.evaluate((box) => {
      const { right } = box.getBoundingClientRect();
      return [...box.querySelectorAll("button")].filter((el) => el.getBoundingClientRect().right > right + 0.5).map((el) => el.textContent);
    });
    check(!wide.length, `${tag}: sticks out at 320 px: ${wide.join(", ")}`);

    await section("changes").getByRole("button", { name: /reply-duration\.ts/ }).first().click();
    await section("changes").locator("table").waitFor();
    check(await section("changes").locator("table").evaluate((el) => el.offsetWidth <= el.parentElement.clientWidth), `${tag}: the patch is wider than its frame`);

    if (locale === "en") {
      const sent = await page.locator("main [data-message]").count();
      await section("pullRequest").getByRole("button", { name: "Ask to fix" }).click();
      const field = page.locator("main [data-composer]");
      check((await field.inputValue()).includes("CI / Windows"), `${tag}: the failing check is not in the draft`);
      check(await field.evaluate((el) => el === document.activeElement), `${tag}: the message box has no focus`);
      check(await page.locator("main [data-message]").count() === sent, `${tag}: the request was sent`);
      await field.fill("");

      await section("commits").locator("h3 button").click();
      await page.reload();
      // `open` starts every load with the panel closed.
      await page.locator("main [data-composer]").waitFor();
      await page.keyboard.press("Control+Alt+b");
      await overview.getByText("#128").waitFor();
      check(await section("commits").locator("h3 button").getAttribute("aria-expanded") === "false", `${tag}: a folded section came back open`);
      await section("commits").locator("h3 button").click();

      await section("commits").locator("li button").nth(1).click();
      await page.locator("[data-git-history]").getByText("test(message): cover a reply still in progress").waitFor();
      await page.keyboard.press("Control+Shift+O");
    }
    await page.keyboard.press("Control+Alt+b");
    await overview.waitFor({ state: "detached" });
    await context.close();
  }
}
