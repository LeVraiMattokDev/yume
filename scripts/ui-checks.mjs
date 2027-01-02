#!/usr/bin/env node
/**
 * UI checks in a real browser, on the demo that `scripts/with-demo.mjs` starts. Exits 1 on any failure.
 *   pnpm check:ui
 * Env: YUME_UI_URL (default http://localhost:1420), CHROMIUM_PATH (default /usr/bin/chromium),
 * YUME_CHECK_LOCALES (default en,fr,de,es), YUME_CHECK_CAPTURES (folder for screenshots and errors when a check throws).
 *
 * 1. Composer toolbar: one line from 256 px (the smallest window, tools open) to 800 px, at rest and during a turn with a message
 *    typed (Queue, Steer and Stop shown), in every language, with the longest agent names and mode
 *    label, and with room taken by the microphone (only there in the installed app). The same for a
 *    message to a Baku, which names it there.
 *    Icon actions keep an accessible name and a tooltip.
 * 2. Pickers from the keyboard (design, agent, effort, mode, project): Enter opens and moves the focus to the
 *    chosen entry, arrows move within a list (left and right between agents and models), Tab stays
 *    inside, Escape closes and gives the focus back to the trigger, choosing gives it back too,
 *    and a click elsewhere keeps the focus where the user clicked. The connection card (no list)
 *    takes the focus itself, keeps Tab inside and gives the focus back on Escape.
 * 3. Usage screen, from the smallest window (900 px) up: nothing sticks out, whatever the period and
 *    the view, and the arrow keys read the chart slice by slice. Limits stack full-width rows, in the
 *    same order, with an even and an odd number of agents.
 * 4. Sidebar at its narrowest: one click archives a thread and Undo puts it back where it was, a
 *    thread at work asks first without anything leaving its row, and the archive slides open and shut.
 *    Sub-agents say their model and their state under their thread, and only there. They fold with the mouse or the
 *    arrow keys, and stay folded after a reload.
 * 5. Conversation: the line that sums up the work reads in the language of the app, opens and closes from
 *    the keyboard, and nothing sticks out of the text, in a thread as in the narrow columns of a comparison.
 * 6. Changes: a commit takes every file at first, then only the ones left checked, with the mouse and from
 *    the keyboard. In the first language only: it really commits.
 * 7. A wide sidebar and tools leave room for the conversation and find bar, even after resizing.
 * 8. On a short phone, requests leave the list and Send within reach. Back closes Find first.
 * 9. Resize while a terminal opens, exit its shell, then start a new one with Enter.
 * 10. Switch between four terminal tabs and verify that output stays with the right shell.
 * 11. Switch between commands, messages and files, then add a review comment to the current draft.
 * 12. Keep drafts, attachments and turn shortcuts across resizes, navigation and rejected sends.
 * 13. Lose real send, dequeue and rewind responses, then recover without a second submission.
 * 14. Read a reply and keep typing on a phone when its Markdown formatter is slow or unavailable.
 * 15. Change revisions before confirming a Git action and verify the exact requests without writing.
 * 16. Complete quoted file mentions without accepting stale results or submitting while waiting.
 * 17. Overview of a branch in each language at 320 px: everything fits, folds, and drafts without sending.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { waitForChatLayout } from "./chat-layout.mjs";
import { gitConfirmationChecks } from "./ui-git.mjs";
import { mentionChecks } from "./ui-mentions.mjs";
import { overviewChecks } from "./ui-overview.mjs";
import { interruptionChecks } from "./ui-recovery.mjs";

const url = process.env.YUME_UI_URL ?? "http://localhost:1420";
const locales = (process.env.YUME_CHECK_LOCALES ?? "en,fr,de,es").split(",");
const WIDTHS = [256, 288, 320, 340, 360, 384, 400, 420, 448, 480, 512, 560, 600, 640, 672, 720, 768, 800];
const AGENT_NAMES = ["Claude Code", "Cursor Agent", "Dream (demo)"];
const USAGE = { en: "Usage", fr: "Utilisation", de: "Nutzung", es: "Uso" };
const WORK = {
  en: "Read 1 file, ran 1 command, edited 1 file",
  fr: "1 fichier lu, 1 commande lancée, 1 fichier modifié",
  de: "1 Datei gelesen, 1 Befehl ausgeführt, 1 Datei bearbeitet",
  es: "1 archivo leído, 1 comando ejecutado, 1 archivo editado",
};
const RUNNING_THREAD = /^Emit git\.changed/;
const COMPOSER = 'div:has(> [data-composer])';

const failures = [];
let passed = 0;
const check = (ok, what) => (ok ? passed++ : failures.push(what));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox"] });

const consoleErrors = [];
let captured = false;
/** Keeps what is on screen when a check throws. Call it before a cleanup that changes the page. */
async function capture() {
  const dir = process.env.YUME_CHECK_CAPTURES;
  if (!dir || captured) return;
  captured = true;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "errors.txt"), [...failures, ...consoleErrors].join("\n"));
  const pages = browser.contexts().flatMap((context) => context.pages());
  await Promise.allSettled(pages.map((page, i) => page.screenshot({ path: join(dir, `page-${i + 1}.png`), timeout: 10_000 })));
}
process.once("uncaughtException", async (error) => {
  await capture();
  console.error(error);
  process.exit(1);
});

async function open(locale, frozenAt, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", ...options });
  await context.addInitScript((l) => {
    if (window !== top) return;
    localStorage.setItem("yume.theme", JSON.stringify("day"));
    localStorage.setItem("yume.locale", l);
    localStorage.setItem("yume.panels", JSON.stringify({ tools: false, terminal: false }));
    localStorage.setItem("yume.seenVersion", "999.0.0");
  }, locale);
  const page = await context.newPage();
  page.on("pageerror", (e) => failures.push(`${locale}: page error ${e.message}`));
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(`${locale}: ${m.text()}`));
  if (frozenAt) {
    await context.addInitScript(() => localStorage.setItem("yume.showMoonPhase", "true"));
    await page.clock.install({ time: new Date(frozenAt.getTime() - 60_000) });
    await page.clock.pauseAt(frozenAt);
  }
  await page.goto(url);
  await page.getByRole("navigation").first().waitFor();
  await page.getByRole("navigation").getByRole("button", { name: RUNNING_THREAD }).first().waitFor({ timeout: 90_000 });
  return { context, page };
}

/** The phone thread list needs no Markdown renderer. A delayed or failed download leaves text and input usable. */
async function renderingChecks(locale) {
  for (const offline of [false, true]) {
    const { context, page } = await open(locale, null, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const module = /\/src\/components\/Markdown\.tsx(?:\?|$)/;
    const { promise, resolve } = Promise.withResolvers();
    try {
      check(!await page.evaluate(() => performance.getEntriesByType("resource").some(({ name }) => name.includes("/components/Markdown.tsx"))),
        "replies: loaded the formatter on the phone thread list");
      const failed = offline && page.waitForEvent("requestfailed", (request) => module.test(request.url()));
      await page.route(module, async (request) => {
        if (offline) return request.abort();
        await promise;
        await request.continue();
      }, { times: 1 });
      const requested = page.waitForRequest(module);
      await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().tap();
      await requested;
      const reply = page.locator("[data-message] .yume-prose").first();
      await reply.waitFor();
      check(Boolean((await reply.textContent()).trim()) && !await reply.locator("p").count(),
        "replies: message unreadable without the formatter");
      const field = page.locator("main [data-composer]");
      await field.fill("Keep typing while loading");
      resolve();
      if (failed) {
        await failed;
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => {
          window.dispatchEvent(new Event("online"));
          done();
        })));
      }
      await reply.locator("p").first().waitFor();
      check(await field.inputValue() === "Keep typing while loading" && await field.evaluate((el) => el === document.activeElement),
        "replies: a slow renderer interrupted editing");
    } finally {
      resolve();
      await context.close();
    }
  }
}

/** Sets the composer's width (0: as laid out) and measures its toolbar. */
async function toolbar(page, width, agent) {
  return page.evaluate(
    ([sel, w, name]) => {
      const root = document.querySelector(sel);
      root.style.width = w ? `${w}px` : "";
      root.style.marginInline = w ? "auto" : "";
      const [, chip] = root.querySelectorAll('button[aria-haspopup="dialog"]');
      const prov = chip?.querySelector("span");
      if (prov && name) prov.textContent = name;
      const bar = root.lastElementChild;
      if (!bar.querySelector("[data-stand-in]")) {
        const mic = Object.assign(document.createElement("span"), { style: "flex: none; width: 32px; height: 32px" });
        mic.dataset.standIn = "mic";
        mic.className = "group-data-[tight~=mic]/bar:hidden";
        bar.children[1].after(mic);
      }
      const kids = [...bar.children].filter((e) => e.checkVisibility());
      const mids = kids.map((e) => e.getBoundingClientRect()).map((r) => r.top + r.height / 2);
      const overflow = [...bar.querySelectorAll("button")].some((b) => {
        const r = b.getBoundingClientRect();
        const box = bar.getBoundingClientRect();
        return b.checkVisibility() && (r.right > box.right + 0.5 || b.scrollWidth > b.clientWidth + 1);
      });
      return { width: Math.round(root.getBoundingClientRect().width), oneLine: Math.max(...mids) - Math.min(...mids) <= 2, overflow };
    },
    [COMPOSER, width, agent],
  );
}

async function toolbarChecks(page, locale, view) {
  for (const agent of view === "turn" ? AGENT_NAMES : [null]) {
    for (const w of WIDTHS) {
      // Container queries settle on the next frame, later on a busy computer.
      await toolbar(page, w, agent);
      await page.waitForTimeout(60);
      let m = await toolbar(page, w, agent);
      for (let i = 0; i < 10 && (!m.oneLine || m.overflow); i++) {
        await page.waitForTimeout(100);
        m = await toolbar(page, w, agent);
      }
      check(m.oneLine && !m.overflow, `${locale} ${view}${agent ? ` (${agent})` : ""} at ${w} px: ${m.oneLine ? "" : "two lines"}${m.overflow ? " overflow" : ""}`);
    }
  }
  await toolbar(page, 0, null);
}

/** Full access, the last mode of the list and the longest label in most languages. */
async function fullAccess(page, trigger) {
  await trigger.click();
  await page.getByRole("option").last().click();
  await closed(page);
}

/** Keys of the three actions of a turn, as their tooltips write them. */
const TURN_KEYS = {
  en: ["(Ctrl Enter)", "(Enter)", "(Esc)"],
  fr: ["(Ctrl Entrée)", "(Entrée)", "(Échap)"],
  de: ["(Strg Enter)", "(Enter)", "(Esc)"],
  es: ["(Ctrl Intro)", "(Intro)", "(Esc)"],
};

/** The three actions of a turn: visible, named, with a tooltip. */
async function actionChecks(page, locale) {
  for (const w of [WIDTHS[0], 800]) {
    await toolbar(page, w, null);
    await page.waitForTimeout(60);
    const names = await page.evaluate(
      ([sel, keys]) => {
        const bar = document.querySelector(sel).lastElementChild;
        return keys.map((key) => {
          const b = [...bar.querySelectorAll("button")].find((x) => x.title.includes(key));
          return b && b.checkVisibility() ? { label: b.getAttribute("aria-label") ?? "", title: b.title } : null;
        });
      },
      [COMPOSER, TURN_KEYS[locale]],
    );
    names.forEach((n, i) => check(n && n.label.length > 0 && n.title.startsWith(n.label), `${locale} turn at ${w} px: ${["Queue", "Steer", "Stop"][i]} without a name or tooltip`));
  }
  await toolbar(page, 0, null);
}

/** Test the real keyboard path, including a rejected send, without interrupting the demo turn. */
async function deliveryChecks(page, locale) {
  const tag = `${locale} delivery`;
  const running = page.getByRole("navigation").getByRole("button", { name: RUNNING_THREAD }).first();
  const field = page.locator(`${COMPOSER} textarea`);
  const [mod, enter] = TURN_KEYS[locale];
  const notice = "Check this again";
  let queueLabel;
  for (const queue of [false, true]) {
    if (queue) {
      await page.setViewportSize({ width: 900, height: 600 });
      await page.keyboard.press("Control+,");
      await page.locator("#settings-tab-shortcuts").click();
      await page.locator("[data-panel-approvals]").waitFor();
      await page.waitForFunction(() => !document.querySelector(".yume-panel")?.getAnimations().length);
      check(await page.evaluate(() => {
        const panel = document.querySelector(".yume-panel").getBoundingClientRect();
        const badge = document.querySelector("[data-panel-approvals]").getBoundingClientRect();
        return panel.bottom <= badge.top && panel.top >= 0;
      }), `${tag}: pending requests cover settings`);
      check(await page.locator('[id^="settings-tab-"] span').evaluateAll((spans) =>
        spans.every((span) => span.scrollWidth <= span.clientWidth && span.scrollHeight <= span.parentElement.clientHeight)
      ), `${tag}: a settings label is cut off`);
      const option = page.locator('#settings-shortcuts [data-radio="steer"]');
      check(await page.locator("#settings-shortcuts dl :is(dt,dd)").evaluateAll((fields) =>
        fields.length > 0 && fields.every((el) => el.scrollWidth <= el.clientWidth + 1)
      ), `${tag}: shortcuts overlap their labels`);
      check(await option.getAttribute("aria-checked") === "true", `${tag}: unexpected initial selection`);
      await option.press("ArrowRight");
      await page.locator('#settings-shortcuts [data-radio="queue"][aria-checked="true"]').waitFor();
      await page.reload();
    }
    await running.click();
    await field.fill(notice);
    const button = page.locator(`${COMPOSER} button[title*="${queue ? enter : mod}"]`);
    const label = await button.getAttribute("aria-label");
    if (!queue) queueLabel = label;
    check(label && label === queueLabel, `${tag}: Queue hint does not match the saved shortcut`);
    await page.evaluate(() => {
      const send = WebSocket.prototype.send;
      window.deliveries = [];
      WebSocket.prototype.send = function (data) {
        const { method, params, id } = JSON.parse(data);
        if (method !== "threads.send") return send.call(this, data);
        window.deliveries.push(params.delivery);
        const reply = { t: "res", id, ok: false, error: { code: "conflict", message: "Test send rejected" } };
        queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(reply) })));
      };
    });
    await field.press("End");
    await field.press("Shift+Enter");
    check(await field.inputValue() === notice + "\n", `${tag}: Shift+Enter lost its line break`);
    await field.fill(notice);
    for (const [i, key] of ["Enter", "Control+Enter"].entries()) {
      await field.press(key);
      await page.waitForFunction((i) => window.deliveries.length > i, i);
      const sent = await page.evaluate(() => window.deliveries);
      check(sent.length === i + 1 && sent[i] === (queue === (i === 0) ? "auto" : "steer"), `${tag}: ${key} sent ${sent[i]} with queue on Enter ${queue}`);
      check(await field.inputValue() === notice, `${tag}: draft lost on rejection`);
    }
  }
}

/** State of the focus: in which dialog, list and entry. */
const focusState = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    const dialog = a?.closest('[role="dialog"]');
    const box = a?.closest('[role="listbox"]');
    const lists = dialog ? [...dialog.querySelectorAll('[role="listbox"]')] : [];
    return {
      inDialog: Boolean(dialog),
      open: document.querySelectorAll('[role="dialog"]:not([data-closing])').length,
      option: a?.getAttribute("role") === "option",
      selected: a?.getAttribute("aria-selected") === "true",
      list: box ? lists.indexOf(box) : -1,
      text: a?.textContent?.trim().slice(0, 40) ?? "",
      trigger: a?.getAttribute("aria-haspopup") === "dialog" && a.getAttribute("aria-expanded") === "false",
      tag: a?.tagName.toLowerCase() ?? "",
    };
  });

/** Focuses the chosen entry of the list that has the focus (or of the first list of the open picker). */
const focusChosen = (page) =>
  page.evaluate(() => {
    const box = document.activeElement?.closest('[role="listbox"]') ?? document.querySelector('[role="dialog"] [role="listbox"]');
    const chosen = box?.querySelector('[aria-selected="true"]');
    chosen?.focus();
    return Boolean(chosen);
  });

async function closed(page) {
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 0, null, { timeout: 2000 }).catch(() => {});
}

/** The keyboard path through one picker. `trigger`: a locator for its button. */
async function chooseChecks(page, tag, columns) {
  let f;
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  await page.keyboard.press("Home");
  if (columns) {
    check(await focusChosen(page), `${tag}: no chosen agent to focus`);
    await page.keyboard.press("Enter");
    f = await focusState(page);
    check(f.option && f.list === 1, `${tag}: Enter on an agent does not move on to its models (${JSON.stringify(f)})`);
  }
  check(await focusChosen(page), `${tag}: no chosen entry to focus (${JSON.stringify(await focusState(page))})`);
  await page.keyboard.press("Enter");
  await closed(page);
  f = await focusState(page);
  check(f.open === 0 && f.trigger, `${tag}: choosing does not give the focus back (${JSON.stringify(f)})`);
}

/** `choose: false` when choosing leaves the screen (a project opens its first thread). */
async function pickerChecks(page, locale, name, trigger, { columns = false, choose = true } = {}) {
  const tag = `${locale} ${name} picker`;
  await trigger.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  let f = await focusState(page);
  check(f.open === 1 && f.inDialog && f.option && f.selected, `${tag}: Enter does not move the focus to the chosen entry (${JSON.stringify(f)})`);
  const start = f.text;

  await page.keyboard.press("ArrowDown");
  f = await focusState(page);
  check(f.inDialog && f.option && f.text !== start, `${tag}: ArrowDown does not move to the next entry`);
  await page.keyboard.press("ArrowUp");
  f = await focusState(page);
  check(f.text === start, `${tag}: ArrowUp does not come back`);
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  f = await focusState(page);
  check(f.option && f.list === 0, `${tag}: Home and End leave the list`);

  if (columns) {
    await page.keyboard.press("ArrowRight");
    f = await focusState(page);
    check(f.option && f.list === 1, `${tag}: ArrowRight does not reach the models`);
    await page.keyboard.press("ArrowLeft");
    f = await focusState(page);
    check(f.option && f.list === 0, `${tag}: ArrowLeft does not come back to the agents`);
  }

  for (let i = 0; i < 5; i++) {
    await page.keyboard.press(i % 2 ? "Shift+Tab" : "Tab");
    await page.keyboard.press("Tab");
    f = await focusState(page);
    check(f.inDialog && f.open === 1, `${tag}: Tab leaves the open picker (${f.tag} ${f.text})`);
  }

  await page.keyboard.press("Escape");
  await closed(page);
  f = await focusState(page);
  check(f.open === 0 && f.trigger, `${tag}: Escape does not close and give the focus back (${JSON.stringify(f)})`);

  // Choosing from the keyboard: the chosen entry again, so nothing changes.
  if (choose) await chooseChecks(page, tag, columns);

  // A click elsewhere closes and leaves the focus there: in the message when the picker does not
  // cover it, else on a blank spot of the thread.
  await trigger.click();
  await page.waitForTimeout(250);
  const spot = await page.evaluate((sel) => {
    const field = document.querySelector(`${sel} textarea`).getBoundingClientRect();
    const mid = [field.left + field.width / 2, field.top + field.height / 2];
    if (document.elementFromPoint(...mid)?.tagName === "TEXTAREA") return { x: mid[0], y: mid[1], field: true };
    for (let y = 120; y < innerHeight; y += 40) {
      const el = document.elementFromPoint(innerWidth * 0.6, y);
      if (el && !el.closest('button, a, input, textarea, [role="dialog"], [tabindex]')) return { x: innerWidth * 0.6, y, field: false };
    }
    return null;
  }, COMPOSER);
  await page.mouse.click(spot.x, spot.y);
  await closed(page);
  f = await focusState(page);
  check(f.open === 0 && !f.trigger && (!spot.field || f.tag === "textarea"), `${tag}: a click elsewhere does not keep the focus there (${f.tag})`);
}

/** A popover without a list (the connection card): the focus goes to the card itself, not to its button. */
async function panelChecks(page, locale, name, trigger) {
  const tag = `${locale} ${name} popover`;
  await trigger.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  let f = await focusState(page);
  check(f.open === 2 && f.inDialog && f.tag === "div", `${tag}: Enter does not move the focus to the card (${JSON.stringify(f)})`);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Tab");
    f = await focusState(page);
    check(f.inDialog && f.open === 2, `${tag}: Tab leaves the open card (${f.tag} ${f.text})`);
  }
  await page.keyboard.press("Escape");
  await page.locator("#settings-connection button[aria-expanded=false]").waitFor();
  f = await focusState(page);
  check(f.open === 1 && f.trigger, `${tag}: Escape does not close and give the focus back (${JSON.stringify(f)})`);
}

async function usageChecks(page, locale) {
  await page.getByRole("button", { name: USAGE[locale], exact: true }).click();
  const screen = page.getByRole("dialog", { name: USAGE[locale], exact: true });
  const chart = screen.getByRole("slider").first();
  await chart.waitFor();
  // The view comes last: on Limits, the period goes away.
  const groups = screen.locator("header").getByRole("radiogroup");
  for (const width of [900, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const group of [groups.first(), groups.last()]) {
      const choices = group.getByRole("radio");
      for (let i = 0; i < (await choices.count()); i++) {
        await choices.nth(i).click();
        await page.waitForTimeout(200);
        const wide = await screen.evaluate((el) => [el, ...el.querySelectorAll("header, .yume-scroll")].some((e) => e.scrollWidth > e.clientWidth + 1));
        check(!wide, `${locale} usage, ${width} px: too wide on "${await choices.nth(i).innerText()}"`);
      }
      await choices.first().click();
    }
  }
  // The width checks end on 24 hours, which can omit models with no recent demo turns.
  await screen.locator('header [data-radio="30d"]').click();
  await modelRows(screen).first().waitFor();
  await chart.focus();
  const last = await chart.getAttribute("aria-valuetext");
  await page.keyboard.press("ArrowLeft");
  const before = await chart.getAttribute("aria-valuetext");
  check(before && before !== last, `${locale} usage: the arrow keys do not move along the chart`);
  await modelChecks(page, screen, locale);
  // A second press at the same coordinates used to land on the backdrop.
  await screen.locator('header [data-radio="tokens"]').click();
  await screen.locator('header [data-radio="90d"]').click();
  await screen.locator('header [data-radio="limits"]').dblclick();
  await screen.locator("article").first().waitFor();
  check(await screen.locator('header [data-radio="limits"][aria-checked=true]').isVisible(), `${locale}: Limits moved under the pointer`);
  await screen.locator('header [data-radio="tokens"]').click();
  check(await screen.locator('header [data-radio="90d"][aria-checked=true]').isVisible(), `${locale}: Limits lost the period`);
  await page.keyboard.press("Escape");
  await screen.waitFor({ state: "detached" });
  for (const hidden of [[], ["gemini"]]) await limitsChecks(page, locale, hidden);
  await page.evaluate(() => ["yume.usageHidden", "yume.usageView"].forEach((key) => localStorage.removeItem(key)));
}

// Usage retains the previous report while a new period loads.
function modelRows(screen) {
  return screen.locator('[aria-busy="false"] tbody tr:has(button[aria-haspopup="dialog"])');
}

/** WebKitGTK 2.52 computes position:relative on table rows as static. Exercise that layout in Chrome too. */
async function modelChecks(page, screen, locale) {
  const rows = modelRows(screen);
  const agents = screen.locator('header button[aria-haspopup="dialog"]');
  for (const metric of ["cost", "tokens"]) {
    await screen.locator(`header [data-radio="${metric}"]`).click();
    await rows.first().waitFor();
    await rows.evaluateAll((items) => items.forEach((row) => { row.style.position = "static"; }));
    // Reopen the first model for Escape after exercising a different row when available.
    const alternate = (await rows.count()) > 1 ? rows.nth(1) : rows.first();
    for (const action of ["close", "outside", "escape"]) {
      const row = action === "outside" ? alternate : rows.first();
      const trigger = row.locator("button");
      const label = await trigger.locator("span").first().innerText();
      const tag = `${locale} ${metric} ${label} (${action})`;
      const target = action === "outside" ? row.locator("td").last() : trigger;
      await target.scrollIntoViewIfNeeded();
      const point = await target.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        return { x, y, sameRow: document.elementFromPoint(x, y)?.closest("tr") === el.closest("tr") };
      });
      check(point.sameRow, `${tag}: another row intercepted the pointer`);
      await page.mouse.click(point.x, point.y);
      const detail = page.getByRole("dialog", { name: label, exact: true });
      await detail.waitFor();
      const chart = detail.getByRole("slider");
      check((await chart.getAttribute("aria-label"))?.startsWith(label + ","), `${tag}: wrong usage chart`);
      await chart.click();
      check(await detail.evaluate((el) => el.contains(document.activeElement)), `${tag}: chart click moved focus outside details`);
      for (const key of ["Tab", "Shift+Tab"]) {
        await page.keyboard.press(key);
        check(await detail.evaluate((el) => el.contains(document.activeElement)), `${tag}: ${key} escaped details`);
      }
      if (action === "close") await detail.locator("header button").click();
      else if (action === "outside") await page.mouse.click(10, 10);
      else await page.keyboard.press("Escape");
      await detail.waitFor({ state: "detached" });
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
      check(!(await detail.count()) && !(await rows.locator('button[aria-expanded="true"]').count()), `${tag}: model reopened after dismissal`);
      check(await trigger.evaluate((el) => el === document.activeElement), `${tag}: focus did not return to the model`);
      await agents.click();
      const list = page.getByRole("listbox").filter({ has: page.getByRole("option", { name: await agents.innerText(), exact: true }) });
      await list.waitFor();
      await page.keyboard.press("Escape");
      await list.waitFor({ state: "detached" });
      check(await screen.isVisible() && !(await detail.count()), `${tag}: Usage closed or model reopened`);
    }
  }
}

/** Providers stack at every width. Narrow rows put the bar below the value. */
async function limitsChecks(page, locale, hidden) {
  await page.evaluate((ids) => {
    localStorage.setItem("yume.usageHidden", JSON.stringify(ids));
    localStorage.setItem("yume.usageView", JSON.stringify("limits"));
  }, hidden);
  await page.getByRole("button", { name: USAGE[locale], exact: true }).click();
  const screen = page.getByRole("dialog", { name: USAGE[locale] });
  await screen.locator("article").first().waitFor();
  const wanted = ["Claude Code", "Codex", "Gemini CLI", "Cursor Agent"].filter((name) => !(hidden.includes("gemini") && name === "Gemini CLI"));
  const header = await screen.locator("article header").last().innerText();
  check(header.split(/\s*\n\s*/).join(" ") === "Cursor Agent Pro", `${locale} limits: Cursor says more than its name and plan (${JSON.stringify(header)})`);
  const list = screen.locator("ul:has(> li > article)");
  for (const [width, theme] of [[360, "mist"], [600, "sunrise"], [900, "sunset"], [1200, "dusk"], [1440, "day"]]) {
    const chatBackground = hidden.length ? "sky" : "solid";
    await page.evaluate(async (state) => (await import("/src/state/store.ts")).set(state), { theme, chatBackground });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    // Exercise a mix of dated and undated windows in the same provider.
    const undated = hidden.length > 0 && width === 1440;
    if (undated) {
      await page.evaluate(async () => {
        const { getState, set } = await import("/src/state/store.ts");
        const usage = structuredClone(getState().usage);
        usage.find((u) => u.providerId === "codex").quota.groups[0].windows[0].resetsAt = null;
        set({ usage });
      });
      await screen.locator("article").filter({ has: page.getByRole("heading", { name: "Codex", exact: true }) })
        .locator("[data-limit]").first().locator("time").waitFor({ state: "detached" });
    }
    const { names, full, meters } = await list.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const providers = [...el.querySelectorAll("article")];
      const full = el.scrollWidth <= el.clientWidth + 1 && providers.every((provider, i) => {
        const rect = provider.getBoundingClientRect();
        return Math.abs(rect.width - box.width) <= 1 && (!i || rect.top >= providers[i - 1].getBoundingClientRect().bottom);
      });
      const first = el.querySelector('[role="meter"]')?.getBoundingClientRect();
      const meters = [...el.querySelectorAll("[data-limit]")].map((row) => {
        const article = row.closest("article");
        const label = row.firstElementChild.textContent;
        if (!label.startsWith(article.querySelector("h2").textContent + " · ")) return false;
        if (article.querySelector("header").getBoundingClientRect().bottom >= row.getBoundingClientRect().top) return false;
        const bar = row.querySelector('[role="meter"]')?.getBoundingClientRect();
        const value = row.querySelector("strong")?.getBoundingClientRect();
        const time = row.querySelector("time");
        if (time && (!time.dateTime || !time.textContent.trim())) return false;
        const reset = time?.getBoundingClientRect();
        if (!bar || !value || row.scrollWidth > row.clientWidth + 1) return false;
        if (Math.abs(first.left - bar.left) > 1 || Math.abs(first.right - bar.right) > 1) return false;
        if (reset && box.width >= 896 && reset.height > parseFloat(getComputedStyle(time).lineHeight) + 1) return false;
        return box.width < 768
          ? bar.width >= row.clientWidth - 1 && bar.top >= value.bottom && (!reset || reset.top >= bar.bottom)
          : bar.width > 150 && bar.right <= value.left && (!reset || value.right <= reset.left);
      });
      return { names: providers.map((a) => a.querySelector("h2").textContent), full, meters };
    });
    const tag = `${locale} limits, ${width} px, ${theme}, ${chatBackground}`;
    check(names.join() === wanted.join(), `${tag}: wrong order (${names.join(", ")})`);
    check(full, `${tag}: providers must stack at full width`);
    check(meters.length > 0 && meters.every(Boolean), `${tag}: missing or misplaced quota bar, value or reset time`);
  }
  await page.evaluate(async () => (await import("/src/state/store.ts")).set({ chatBackground: "solid" }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Escape");
  await screen.waitFor({ state: "detached" });
}

const order = (page) => page.locator("aside nav [data-scroll-box]").first().locator("[data-row]").evaluateAll((rows) => rows.map((row) => row.dataset.row));

/** A reply landing between the modifier and digit must not send the user to another thread. */
async function numberChecks(page, locale) {
  const tag = `${locale} thread shortcuts`;
  const hints = page.locator("nav [data-thread-number]");
  const key = locale === "fr" ? "Meta" : "Control";
  await page.mouse.move(700, 300);
  const old = await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    const { threads, pinnedThreads } = getState();
    const first = threads.find((row) => row.title === "Rename vacation photos");
    const other = threads.find((row) => row.title === "xterm.js terminal panel");
    window.putFirst = (active) => {
      const row = active ? other : first;
      set({ threads: [row, ...threads.filter((x) => x !== row)], pinnedThreads: [] });
    };
    window.restoreOrder = () => set({ threads, pinnedThreads });
    window.putFirst(false);
    return first.id;
  });
  const firstKey = () => page.locator("nav [data-scroll-box] [data-row]").first().getAttribute("data-row");
  await page.waitForFunction((id) => document.querySelector("nav [data-scroll-box] [data-row]")?.dataset.row === id, old);
  await page.keyboard.down(key);
  await hints.first().waitFor();
  const digits = await hints.evaluateAll((items) => items.map((el) => Number(el.dataset.threadNumber)));
  check(digits.length > 1 && digits.length <= 9 && digits.every((n, i) => n === i + 1), `${tag}: incorrect numbers`);
  check(await hints.evaluateAll((items) => items.every((el) => el.closest("button").getAttribute("aria-keyshortcuts").includes("Control+" + el.dataset.threadNumber))),
    `${tag}: missing shortcut on a numbered button`);
  await page.evaluate(() => window.putFirst(true));
  await page.waitForTimeout(300);
  check(await firstKey() === old, `${tag}: moved a numbered row during the shortcut`);
  await page.keyboard.press("1");
  await page.keyboard.up(key);
  await hints.first().waitFor({ state: "hidden" });
  await page.waitForFunction((id) => document.querySelector("nav [aria-current=page]")?.closest("[data-row]")?.dataset.row === id, old);
  check(await firstKey() !== old, `${tag}: did not release the order with the modifier`);
  await page.evaluate(() => window.restoreOrder());
  await page.keyboard.down(key);
  await hints.first().waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await hints.first().waitFor({ state: "hidden" });
  await page.keyboard.up(key);
  await page.keyboard.down(key);
  await page.keyboard.press("k");
  await page.getByRole("dialog").getByRole("combobox").waitFor();
  await page.waitForTimeout(320);
  check((await hints.count()) === 0, `${tag}: drew numbers behind another shortcut`);
  await page.keyboard.up(key);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").getByRole("combobox").waitFor({ state: "hidden" });
}

/** The sub-agents of a thread live in the sidebar alone, and fold into its row. */
async function subagentChecks(page, locale, row) {
  const tag = `${locale} sub-agents`;
  const parent = row("Design system night mode").first();
  const child = row("Night tokens");
  const fold = parent.locator("[data-fold]");
  const focused = () => page.evaluate(() => document.activeElement?.closest("[data-row]")?.dataset.row);
  const id = (of) => of.getAttribute("data-row");
  check((await child.locator("button").first().textContent()).includes("Moon"), `${tag}: a sub-agent does not name its model`);
  check((await child.locator("button").first().getAttribute("aria-description"))?.includes("Design system night mode"), `${tag}: a sub-agent does not name its parent for screen readers`);
  const [above, below] = [await parent.boundingBox(), await child.boundingBox()];
  check(below.height > above.height && await child.evaluate((el) => el.scrollWidth <= el.clientWidth), `${tag}: the second line does not fit`);

  await parent.locator("button").first().click();
  await page.locator(".conversation-sheet").waitFor();
  // Night tokens waits for an answer: its request shows there like anyone's.
  check((await page.locator(".conversation-sheet").getByText(/^(Dusk contrast|Icon stroke audit)$/).count()) === 0, `${tag}: still listed in the conversation`);

  await fold.click();
  await child.waitFor({ state: "hidden" });
  const foldLabel = await fold.getAttribute("aria-label");
  check((await fold.getAttribute("aria-expanded")) === "false" && /^3\D/.test(foldLabel) && foldLabel.includes("Design system night mode"), `${tag}: the folded row does not name its parent and count`);
  await page.reload();
  await parent.waitFor();
  check((await fold.getAttribute("aria-expanded")) === "false" && (await child.count()) === 0, `${tag}: unfolded by a reload`);

  await parent.locator("button").first().focus();
  await page.keyboard.press("ArrowRight");
  await child.waitFor();
  await page.keyboard.press("ArrowRight");
  check(await focused() === await id(row("Dusk contrast")), `${tag}: the right arrow does not go in`);
  await page.keyboard.press("ArrowDown");
  check(await focused() === await id(row("Icon stroke audit")), `${tag}: the down arrow does not go to the next one`);
  await page.keyboard.press("ArrowLeft");
  check(await focused() === await id(parent), `${tag}: the left arrow does not go back to the thread`);
  await page.keyboard.press("ArrowLeft");
  await child.waitFor({ state: "hidden" });

  // Opened from the search, a folded sub-agent shows where it is.
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog").getByRole("combobox");
  await search.fill("Night tokens");
  await page.getByRole("option").filter({ hasText: "Night tokens" }).first().click();
  await child.locator("[aria-current=page]").waitFor();
  await page.mouse.move(700, 300);
}

async function sidebarChecks(page, locale) {
  const tag = `${locale} sidebar`;
  const list = page.locator("aside nav [data-scroll-box]").first();
  const archive = page.locator("aside nav .yume-drawer button[aria-expanded]");
  // Undo sits beside the button that opens the archive, for a few seconds.
  const undo = archive.locator("xpath=following-sibling::button");
  const row = (title) => list.locator("[data-row]", { hasText: title });
  await page.evaluate(() => localStorage.setItem("yume.sidebarWidth", "220"));
  await page.reload();
  await row(RUNNING_THREAD).first().waitFor();

  await numberChecks(page, locale);
  await subagentChecks(page, locale, row);
  const before = await order(page);
  const idle = row("Rename vacation photos");
  await idle.hover();
  await idle.getByRole("button").nth(1).click();
  await undo.waitFor();
  await page.waitForTimeout(400);
  check((await idle.count()) === 0, `${tag}: one click does not archive a thread`);
  await undo.click();
  await idle.waitFor();
  await page.waitForTimeout(400);
  check(JSON.stringify(await order(page)) === JSON.stringify(before), `${tag}: Undo does not put the thread back in its place`);

  const running = row(RUNNING_THREAD).first();
  await running.hover();
  await running.getByRole("button").nth(1).click();
  await page.waitForTimeout(200);
  const asks = await running.evaluate((el) => {
    const question = el.querySelector("[data-armed]")?.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return question ? question.left >= box.left && question.right <= box.right : null;
  });
  check(asks !== null, `${tag}: a thread at work is archived without a question`);
  check(asks !== false, `${tag}: the question leaves the row`);

  check(await list.evaluate((box) => box.clientHeight <= box.firstElementChild.offsetHeight + 9),
    `${tag}: extra space between the active threads and the archive`);
  const closedAt = (await archive.boundingBox()).y;
  await archive.click();
  await page.waitForTimeout(500);
  const nav = await page.locator("aside nav").boundingBox();
  const openAt = (await archive.boundingBox()).y;
  const drawer = await page.locator("#archived-threads").boundingBox();
  check(openAt <= closedAt && drawer && drawer.y + drawer.height <= nav.y + nav.height + 1 && drawer.height <= nav.height * 0.6 + 1, `${tag}: the archive opens at ${Math.round(openAt)} px`);
  await archive.click();
  await page.waitForTimeout(500);
  check((await archive.boundingBox()).y === closedAt, `${tag}: the archive does not close where it opened`);

  const group = page.locator("[data-group-projects]");
  await group.click();
  const project = list.locator("[data-project]").filter({ hasText: "yume" });
  const fold = project.locator("button[aria-expanded]");
  await fold.click();
  await running.waitFor({ state: "hidden" });
  check(await idle.isVisible(), `${tag}: folding a project hides other threads`);
  await fold.click();
  await running.waitFor();
  const filter = page.locator("[data-thread-filter]");
  await filter.click();
  await page.getByRole("menuitem").nth(2).click();
  await idle.waitFor({ state: "hidden" });
  check((await running.isVisible()) && (await row("Night tokens").isVisible()), `${tag}: approval requests missing from filtered list`);
  await filter.click();
  await page.getByRole("menuitem").first().click();
  await idle.waitFor();
  await page.reload();
  await project.waitFor();
  check((await group.getAttribute("aria-pressed")) === "true", `${tag}: lost the project view on reload`);
  await group.click();
  await project.waitFor({ state: "hidden" });
  check(JSON.stringify(await order(page)) === JSON.stringify(before), `${tag}: project view changed the recent order`);

  const worktree = list.getByRole("button", { name: /^xterm\.js terminal panel/ }).first();
  const branch = (await worktree.getAttribute("title")).split("\n").at(-1);
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog").getByRole("combobox");
  await search.fill(branch);
  const match = page.getByRole("option").filter({ hasText: branch }).first();
  check((await match.textContent()).includes("xterm.js terminal panel"), `${tag}: cannot find a thread by its worktree branch`);
  await search.press("Escape");
  await search.waitFor({ state: "hidden" });

  const desktop = page.viewportSize();
  const toggle = page.locator("[data-toggle-sidebar]");
  const compact = page.locator("[data-compact-sidebar]");
  await worktree.click();
  await page.locator(".conversation-sheet").waitFor();
  await page.keyboard.press("Control+b");
  await compact.waitFor();
  check(!(await list.isVisible()) && await toggle.getAttribute("aria-expanded") === "false", `${tag}: did not fold the list`);
  await compact.locator("[aria-haspopup=dialog]").click();
  await search.waitFor();
  await search.press("Control+b");
  check(await compact.isVisible(), `${tag}: a dialog changed the workspace`);
  await search.press("Escape");
  await search.waitFor({ state: "hidden" });
  await page.reload();
  await compact.waitFor();
  await toggle.click();
  await list.waitFor();
  check((await page.locator(".thread-rail").boundingBox())?.width === 220, `${tag}: compact mode lost the previous width`);
  await worktree.click();
  await page.keyboard.press("Control+Shift+g");
  await page.locator(".git-review").waitFor();
  await page.setViewportSize({ width: 768, height: 600 });
  await compact.waitFor();
  await toggle.click();
  await worktree.waitFor();
  check(!(await page.locator(".git-review").isVisible()), `${tag}: the expanded list did not make room for the thread`);
  await page.setViewportSize({ width: 900, height: 440 });
  await page.waitForTimeout(300);
  const actions = page.locator(".thread-actions");
  const end = await actions.locator("button").last().boundingBox();
  check(end.x + end.width <= (await toggle.boundingBox()).x, `${tag}: compact toggle covers Search`);
  check(await actions.evaluate((e) => [...e.children].every((b) => b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight)), `${tag}: actions overflow in a short desktop window`);
  const selected = await worktree.boundingBox();
  const bounds = await list.boundingBox();
  check(selected.y >= bounds.y && selected.y + selected.height <= bounds.y + bounds.height, `${tag}: selected thread out of sight after resize`);
  const first = list.locator("[data-row]").first();
  await page.setViewportSize({ width: 640, height: 810 });
  await page.locator(".clairiere").waitFor({ state: "hidden" });
  // The phone goes back through the thread the user came from, then to the list.
  for (let step = 0; step < 2 && !(await list.isVisible()); step++) await page.locator("main header button").first().click();
  await first.waitFor();
  check((await first.boundingBox()).height === 43, `${tag}: phone rows did not grow on resize`);
  await page.setViewportSize(desktop);
  await page.locator(".clairiere").waitFor();
  await first.waitFor();
  check((await first.boundingBox()).height === 32, `${tag}: desktop rows did not shrink on resize`);
}

/** What is wider than the boxes that scroll the conversations up and down. */
const wide = (page) =>
  page.evaluate(() => {
    const boxes = new Set([...document.querySelectorAll("[data-message]")].map((m) => m.closest(".yume-scroll")));
    return [...boxes].filter((box) => box.scrollWidth > box.clientWidth).map((box) => `${box.scrollWidth} px in ${box.clientWidth}`);
  });

async function historyRetryChecks(page, locale, area) {
  // A stale local copy can coexist with a failed reload. Retrying reloads history, never a new turn.
  const contender = await area.getAttribute("data-contender");
  for (const cached of [true, false]) {
    await page.evaluate(async ({ contender, cached }) => {
      const { getState, set } = await import("/src/state/store.ts");
      const threadId = contender ?? getState().activeThreadId;
      const send = WebSocket.prototype.send;
      window.retryRequests = [];
      WebSocket.prototype.send = function (data) {
        const { method, params, id } = JSON.parse(data);
        if (params?.threadId === threadId && ["threads.messages", "threads.send"].includes(method)) {
          window.retryRequests.push(method);
          if (method === "threads.send") {
            const reply = { t: "res", id, ok: false, error: { code: "conflict", message: "Unexpected retry" } };
            queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(reply) })));
            return;
          }
        }
        return send.call(this, data);
      };
      window.undoRetryCheck = () => { WebSocket.prototype.send = send; };
      const { messages, loadErrors } = getState();
      set({ loadErrors: { ...loadErrors, [threadId]: "History unavailable" },
        ...(!cached && { messages: { ...messages, [threadId]: undefined } }) });
    }, { contender, cached });
    const retry = area.getByRole("alert").filter({ hasText: "History unavailable" }).getByRole("button");
    await retry.click();
    await page.waitForFunction(() => window.retryRequests.length > 0);
    const requests = await page.evaluate(() => { window.undoRetryCheck(); return window.retryRequests; });
    check(requests.join() === "threads.messages", `${locale} ${contender ? "comparison" : "thread"}: retry with cached=${cached} sent ${requests.join()}`);
    await area.locator("[data-message]").first().waitFor();
  }
}

async function conversationChecks(page, locale) {
  const tag = `${locale} conversation`;
  const threads = page.getByRole("navigation");
  await threads.getByRole("button", { name: /^Design system/ }).first().click();
  const line = page.locator("[data-message]").getByRole("button", { name: WORK[locale] }).first();
  await line.waitFor({ timeout: 5000 }).catch(() => {});
  check(await line.isVisible(), `${tag}: no line reads "${WORK[locale]}"`);
  if (!(await line.isVisible())) return;
  const steps = page.locator("[data-message]").first().locator("xpath=following-sibling::*").getByText("packages/daemon/src/server.ts");
  await line.focus();
  await page.keyboard.press("Enter");
  check(await steps.first().isVisible(), `${tag}: Enter does not open the steps`);
  for (const width of [900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    const out = await wide(page);
    check(!out.length, `${tag}: ${out} at ${width} px`);
  }
  await page.keyboard.press("Enter");
  check((await steps.count()) === 0, `${tag}: Enter does not close the steps`);
  await historyRetryChecks(page, locale, page.locator(".conversation-sheet"));

  await threads.getByRole("button", { name: /^Readable durations/ }).first().click();
  await page.locator("[data-contender] [data-message]").nth(2).waitFor();
  await historyRetryChecks(page, locale, page.locator("[data-contender]").first());
  const out = await wide(page);
  check(!out.length, `${tag}: ${out} in a comparison`);
  const toggle = page.locator("main header button[data-review-toggle]");
  await toggle.click();
  check(!(await page.locator(".thread-rail").isVisible()), `${tag}: comparison did not expand`);
  await toggle.click();
  check(await page.locator(".thread-rail").isVisible(), `${tag}: comparison did not restore the thread list`);
}

// Check the visible end, since even a box scrolled to scrollHeight can have empty space below the reply.
{
  const { context, page } = await open("en", undefined, { viewport: { width: 1200, height: 600 } });
  try {
    await page.getByRole("navigation").getByRole("button", { name: /^Design system night mode/ }).first().click();
    const transcript = page.locator(".conversation-sheet .chat-messages");
    await transcript.locator("[data-message]").nth(3).waitFor();
    // Fold the demo's background requests without answering them.
    await page.locator(".conversation-sheet [data-card]").first().waitFor();
    await page.evaluate(async () => {
      const { getState, postponeApproval } = await import("/src/state/store.ts");
      for (const a of getState().approvals) postponeApproval(a.requestId);
    });
    await page.waitForTimeout(300);
    check(await transcript.evaluate((content) => {
      const area = content.parentElement.parentElement;
      const count = area.querySelector('[role="region"][aria-live="polite"] + button');
      if (!count || area.querySelector("[data-card]")) return false;
      const height = area.getBoundingClientRect().bottom - count.getBoundingClientRect().top;
      return Math.abs(parseFloat(getComputedStyle(content).paddingBottom) - Math.max(40, height)) <= 1;
    }), "Folded approvals still reserve space for the cards");
    for (const chatBackground of ["solid", "sky"]) {
      for (const status of ["running", "idle"]) {
        await page.evaluate(async ({ chatBackground, status }) => {
          const { getState, set } = await import("/src/state/store.ts");
          const { activeThreadId: id, threads, messages } = getState();
          const history = messages[id].slice();
          history[history.length - 1] = { ...history.at(-1), state: status === "running" ? "streaming" : "complete" };
          set({
            chatBackground, approvals: [],
            threads: threads.map((t) => t.id === id ? { ...t, status } : t),
            messages: { ...messages, [id]: history },
          });
        }, { chatBackground, status });
        await page.waitForTimeout(300);
        const ok = await transcript.evaluate((content) => {
          const box = content.parentElement;
          const last = content.lastElementChild;
          box.scrollTop = box.scrollHeight;
          const gap = box.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
          return box.scrollTop > 0 && Math.abs(gap - 40) <= 1;
        });
        check(ok, `${chatBackground} ${status}: the transcript scrolls past its last message`);
      }
    }
  } finally {
    await context.close();
  }
}

/** A temporary textarea measurement must not clamp the transcript's scroll position. */
async function transcriptChecks(page, locale, field) {
  const size = page.viewportSize();
  const previous = await field.inputValue();
  const scroll = page.locator('main [class*="container/transcript"] > .yume-scroll');
  const atBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
  await field.fill("Check the theme.\nZoom in.\nVerify the cursor.");
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(300);
  check(await scroll.evaluate(atBottom), `${locale}: a resize hid the end of the last reply`);
  await field.press("Backspace");
  await page.waitForTimeout(150);
  check(await scroll.evaluate(atBottom), `${locale}: deleting one character scrolled the reply up`);
  await field.press("PageUp");
  await page.waitForTimeout(450);
  await field.press("Backspace");
  await page.waitForTimeout(150);
  check(!await scroll.evaluate(atBottom), `${locale}: editing a draft interrupted reading older messages`);
  await page.setViewportSize(size);
  await field.fill(previous);
}

async function workspaceChecks(page, locale) {
  const rail = page.locator(".thread-rail");
  const resize = page.locator(".clairiere > :first-child > [role=separator]");
  const tools = page.locator(".clairiere > :last-child > [role=separator]");
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  const field = page.locator("main [data-composer]");
  await field.fill("Check the terminal and review the changes. ".repeat(6));
  await page.evaluate(() => {
    window.resizeLoops = 0;
    window.addEventListener("error", (e) => {
      if (e.message.startsWith("ResizeObserver loop")) window.resizeLoops++;
    });
  });
  await resize.focus();
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+Shift+G");
  await page.locator(".git-review").waitFor();
  await transcriptChecks(page, locale, field);
  await page.keyboard.press("Control+f");
  const find = page.locator("main [role=search]");
  await find.locator("input").fill("no such text");
  for (const width of [900, 856, 768, 1440]) {
    await page.setViewportSize({ width, height: 600 });
    await page.waitForTimeout(200);
    const tag = `${locale} workspace at ${width} px`;
    const sheet = await page.locator(".conversation-sheet").boundingBox();
    const box = await field.boundingBox();
    const search = await find.boundingBox();
    check(box?.width >= 256, `${tag}: only ${box?.width} px for a message`);
    check(await field.evaluate((e) => e.clientHeight === Math.min(260, e.scrollHeight)), `${tag}: draft text clipped`);
    check(await field.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight <= 1), `${tag}: the end of the draft went out of view`);
    check(search && sheet && search.x >= sheet.x && search.x + search.width <= sheet.x + sheet.width, `${tag}: find bar clipped`);
    check((await rail.isVisible()) === (width >= 856), `${tag}: unexpected thread list visibility`);
    if (width === 900) {
      await resize.click();
      await page.keyboard.press("ArrowRight");
      await tools.click();
      await page.keyboard.press("ArrowLeft");
    }
    if (width === 768) {
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog").getByRole("combobox");
      await palette.waitFor();
      check(await palette.evaluate((e) => e === document.activeElement), `${tag}: cannot switch threads from the keyboard`);
      await page.keyboard.press("Escape");
      await palette.waitFor({ state: "hidden" });
    }
  }
  check((await rail.boundingBox())?.width === 420, `${locale} workspace: lost the chosen sidebar width`);
  check((await tools.getAttribute("aria-valuenow")) === "440", `${locale} workspace: lost the chosen tools width`);
  const handle = await tools.boundingBox();
  await page.mouse.move(handle.x + 5, handle.y + 50);
  await page.mouse.down();
  await page.mouse.move(handle.x - 75, handle.y + 50, { steps: 4 });
  await page.mouse.up();
  check((await tools.getAttribute("aria-valuenow")) === "520", `${locale} workspace: cannot drag the tools`);
  await tools.dblclick();
  check((await tools.getAttribute("aria-valuenow")) === "440", `${locale} workspace: double click did not restore the tools`);
  await find.locator("input").focus();
  await page.keyboard.press("Escape");
  const review = page.locator("aside:has(.git-review) > header > button[aria-pressed]").first();
  for (const [key, target] of [
    ["Control+f", find.locator("input")],
    ["Control+l", field],
    ["F2", page.locator("main header input")],
    ["Escape", review],
  ]) {
    const expand = await review.getAttribute("aria-label");
    await review.click();
    const restore = await review.getAttribute("aria-label");
    check(expand && restore && expand !== restore && !/\p{L}\?\p{L}/u.test(expand + restore), `${locale} workspace: broken review labels`);
    await page.keyboard.press(key);
    await target.waitFor();
    check(await target.evaluate((e) => e === document.activeElement) && await field.isVisible(), `${locale} workspace: ${key} lost focus in expanded review`);
    if (key === "Control+f" || key === "F2") await page.keyboard.press("Escape");
  }
  await field.fill("");
  check((await field.boundingBox())?.height < 60, `${locale} workspace: message box did not shrink`);
  await page.keyboard.press("Control+Shift+G");
  await page.setViewportSize({ width: 1440, height: 900 });
  check((await page.evaluate(() => window.resizeLoops)) === 0, `${locale} workspace: resize loop`);
  if (locale === locales[0]) {
    // Reload before the typing debounce expires.
    await field.fill("Remember the last keystrokes");
    await page.reload();
    await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
    check((await field.inputValue()) === "Remember the last keystrokes", "workspace: lost a draft on immediate reload");
    await field.fill("");
  }
}

async function paletteChecks(page, locale) {
  const box = page.getByRole("dialog").getByRole("combobox");
  await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    window.reopenConnection = () => set({ connection: { ...getState().connection } });
    const send = WebSocket.prototype.send;
    window.searchRequests = [];
    WebSocket.prototype.send = function (data) {
      const { id, method, params } = JSON.parse(data);
      if (method === "threads.search" || method === "files.find") window.searchRequests.push(method);
      if (method === "threads.search" && window.dropMessageSearch) {
        window.dropMessageSearch = false;
        window.lastPhrase = params.query;
        const reply = { t: "res", id, ok: false, error: { code: "internal", message: "Temporary search failure" } };
        queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(reply) })));
        return;
      }
      return send.call(this, data);
    };
    window.restoreSearch = () => { WebSocket.prototype.send = send; };
  });
  for (const [key, query, method] of [["Control+k", "terminal", "threads.search"], ["Control+p", "Composer.tsx", "files.find"]]) {
    await page.keyboard.press(key);
    await box.fill(query);
    await page.waitForFunction((name) => window.searchRequests.includes(name), method);
    await page.evaluate(() => window.reopenConnection());
    await page.waitForFunction((name) => window.searchRequests.filter((m) => m === name).length >= 2, method);
    check((await box.inputValue()) === query && await box.evaluate((e) => e === document.activeElement), `${locale}: lost the query on reconnect in ${method}`);
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "hidden" });
  }
  const field = page.locator("main [data-composer]");
  const original = await field.inputValue();
  await field.fill("Keep this draft");
  await page.evaluate(() => { window.searchRequests = []; window.dropMessageSearch = true; });
  await field.press("Control+k");
  await box.fill("« terminal panel »");
  const retry = page.locator("[data-retry-search]");
  await retry.waitFor();
  check(await page.evaluate(() => window.lastPhrase === "terminal panel"), "Search: the message query included the quotes");
  const result = page.getByRole("dialog").getByRole("option").filter({ hasText: "xterm.js terminal panel" });
  check(await result.count() === 1, "Search: lost local titles after a failed message search");
  await box.press("Shift+Tab");
  check(await retry.evaluate((e) => e === document.activeElement), "Search: cannot reach Retry from the keyboard");
  await retry.press("Enter");
  await retry.waitFor({ state: "hidden" });
  await page.waitForFunction(() => window.searchRequests.filter((m) => m === "threads.search").length >= 2);
  check(await box.inputValue() === "« terminal panel »" && await box.evaluate((e) => document.activeElement === e),
    "Search: Retry lost the query or keyboard focus");
  await box.fill('"xterm panel"');
  check(!await result.count(), "Search: a quoted title skipped intervening words");
  await box.fill("xterm panel");
  check(await result.count() > 0, "Search: cannot return to fuzzy title search");
  await box.press("Escape");
  await box.waitFor({ state: "hidden" });
  await field.press("Control+k");
  const filter = page.locator("[data-palette-actions]");
  await box.press("Tab");
  check(await filter.evaluate((b) => b === document.activeElement), `${locale}: cannot reach the action filter`);
  await filter.press("Enter");
  check((await box.inputValue()).startsWith(">") && await filter.getAttribute("aria-pressed") === "true", `${locale}: action mode not selected`);
  check(!(await page.locator('[role="dialog"] [role="option"]:not([data-palette-action])').count()), `${locale}: non-action in filtered list`);
  await page.evaluate(() => { window.searchRequests = []; });
  await box.fill("> git");
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.searchRequests.length === 0), `${locale}: action filter searched private messages or files`);
  await page.keyboard.press("Enter");
  // The dialog stays mounted for the exit animation. Wait for it before reopening.
  await box.waitFor({ state: "hidden" });
  await page.locator(".git-review").waitFor();
  check((await field.inputValue()) === "Keep this draft", `${locale}: opening a tool lost the draft`);
  await page.keyboard.press("Control+Shift+g");
  await page.keyboard.press("Control+k");
  await box.fill("> sidebar");
  await page.keyboard.press("Enter");
  await page.locator("[data-compact-sidebar]").waitFor();
  await box.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+b");
  await page.locator(".thread-rail").waitFor();
  await field.fill(original);
  await page.evaluate(() => window.restoreSearch());
}

/** The code pane owns Find only when focused. The conversation keeps its draft and layout. */
async function codeFindChecks(page, tag, target, kind, query) {
  const panel = page.locator("aside [data-code-scope]:visible");
  const search = panel.getByRole("search");
  const field = search.locator("input");
  const name = `yume-${kind}-find`;
  const expanded = await page.locator('[data-review="wide"]').count();
  const draft = await page.locator("main [data-composer]").inputValue();
  await target.press("Control+f");
  await field.waitFor();
  check(await field.evaluate((el) => el === document.activeElement) && !await page.locator("main [role=search]").count(), `${tag}: Find left the code`);
  await field.fill(query);
  await page.waitForFunction((name) => CSS.highlights.has(name + "-current"), name);
  const hits = await page.evaluate((name) => [...CSS.highlights.get(name)].map((range) => String(range)), name);
  check(hits.length > 0 && hits.every((hit) => hit.toLowerCase() === query.toLowerCase()), `${tag}: wrong code ranges`);
  const count = search.locator("[aria-live] [aria-hidden]");
  const position = await count.textContent();
  if (kind === "file") {
    check(hits.length > 1, `${tag}: did not match across syntax tokens`);
    await field.press("Enter");
    check(await count.textContent() !== position, `${tag}: Enter did not select another match`);
    await field.press("Shift+Enter");
    check(await count.textContent() === position, `${tag}: Shift+Enter lost the original match`);
  }
  await field.press("Control+f");
  check(await field.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length), `${tag}: repeated Find did not select the query`);
  await search.getByRole("button").first().press("Escape");
  await search.waitFor({ state: "hidden" });
  check(await target.evaluate((el) => el === document.activeElement) &&
    await page.locator('[data-review="wide"]').count() === expanded &&
    await page.locator("main [data-composer]").inputValue() === draft, `${tag}: search lost focus, layout or draft`);
  check(await page.evaluate((name) => !CSS.highlights.has(name) && !CSS.highlights.has(name + "-current"), name), `${tag}: stale code highlights`);
}

async function quickOpenChecks(page, locale) {
  const tag = `${locale} Quick Open`;
  const field = page.locator("main [data-composer]");
  const before = await field.inputValue();
  await field.fill("Keep my draft while I look at the implementation");
  await field.press("Control+p");
  const dialog = page.getByRole("dialog");
  const search = dialog.getByRole("combobox");
  await search.waitFor();
  const placeholder = await search.getAttribute("placeholder");
  const option = dialog.getByRole("option");
  await option.first().waitFor();
  check(await search.evaluate((e) => e === document.activeElement), `${tag}: search did not take focus`);
  await search.fill("missing-file-783628592");
  await page.waitForTimeout(200);
  check(await option.count() === 0, `${tag}: kept old matches`);
  await search.fill("cmpsrtsx");
  await option.nth(1).waitFor();
  await search.press("ArrowDown");
  const second = option.nth(1);
  const chosen = await second.getAttribute("id");
  const active = dialog.getByRole("option", { selected: true });
  const directory = await second.locator("[title]").getAttribute("title");
  for (const token of [":", "2", ":", "8"]) {
    await search.pressSequentially(token);
    check(await active.getAttribute("id") === chosen, `${tag}: changed file after typing ${await search.inputValue()}`);
  }
  await search.fill("cmpsrtsx#L2");
  check(await active.getAttribute("id") === chosen, `${tag}: changed file when pasting a line number`);
  await search.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await page.locator("aside [data-file-line='2']").waitFor();
  check(await page.locator("aside [role=treeitem][aria-selected=true]").getAttribute("title") === directory + "Composer.tsx", `${tag}: opened the wrong Composer on line 2`);
  await field.press("Control+p");
  await search.fill("cmpsrtsx:120");
  const desktop = option.filter({ hasText: "apps/desktop/src/components/" }).filter({ hasText: "Composer.tsx:120" });
  await desktop.waitFor();
  check((await option.filter({ hasText: "Composer.tsx:120" }).count()) >= 2, `${tag}: paths with the same filename merged`);
  await search.fill("desktop/src/components/Composer.tsx:120:8");
  await desktop.waitFor();
  await search.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  const row = page.locator("aside [role=treeitem][aria-selected=true]");
  await row.waitFor();
  check(await row.getAttribute("title") === "apps/desktop/src/components/Composer.tsx", `${tag}: opened the wrong file`);
  const line = page.locator("aside [data-file-line]");
  await line.waitFor();
  check(await line.getAttribute("data-file-line") === "120", `${tag}: missed the requested line`);
  check(await field.evaluate((e) => e === document.activeElement) && (await field.inputValue()).startsWith("Keep my draft"), `${tag}: focus or draft lost`);
  const normal = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(300);
  const visible = (el) => {
    const box = el.closest('[role="tree"], .yume-scroll-sky').getBoundingClientRect();
    const item = el.getBoundingClientRect();
    return item.top >= box.top - 1 && item.bottom <= box.bottom + 1;
  };
  check(await row.evaluate(visible) && await line.evaluate(visible), `${tag}: resized past the selected file or line`);
  await line.evaluate((el) => { el.closest(".yume-scroll-sky").scrollTop = 0; });
  await page.waitForTimeout(100);
  await page.setViewportSize(normal);
  await page.waitForTimeout(200);
  check(!(await line.evaluate(visible)), `${tag}: forced a reader back to the highlighted line`);
  const comment = page.locator("aside [data-add-comment]");
  await comment.focus();
  await comment.press("Enter");
  const editor = page.locator("[data-review-note]");
  check((await editor.locator("code").textContent()).endsWith(":120"), `${tag}: file comment ignored the requested line`);
  await editor.locator("textarea").press("Escape");
  await editor.waitFor({ state: "hidden" });
  const gutter = page.locator("aside [data-review-gutter]");
  check(await gutter.count() === 1, `${tag}: file has no focusable gutter`);
  if (await gutter.count()) {
    await codeFindChecks(page, tag, gutter, "file", "import {");
    await gutter.focus();
    await gutter.press("ArrowDown");
    await gutter.press("Shift+ArrowUp");
    await gutter.press("Shift+ArrowUp");
    await gutter.press("Enter");
    check((await editor.locator("code").textContent()).endsWith(":119-121"), `${tag}: missing file range from keyboard`);
    await editor.locator("textarea").press("Escape");
    await editor.waitFor({ state: "hidden" });
    check(await gutter.evaluate((e) => e === document.activeElement), `${tag}: Escape did not return to the file lines`);
    await gutter.press("End");
    check(await line.evaluate(visible) && Number(await line.getAttribute("data-file-line")) > 120, `${tag}: file end not in view`);
    await gutter.press("Home");
    check(await line.evaluate(visible) && (await line.getAttribute("data-file-line")) === "1", `${tag}: Home did not return to line one`);
    await page.locator("aside [data-review-source]").evaluate((code) => {
      const text = code.textContent;
      const a = text.indexOf("\n") + 1;
      const b = text.indexOf("\n", text.indexOf("\n", a) + 1);
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let offset = 0;
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const end = offset + node.length;
        if (offset <= a && end > a) range.setStart(node, a - offset);
        if (end >= b) { range.setEnd(node, b - offset); break; }
        offset = end;
      }
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await comment.click();
    check((await editor.locator("code").textContent()).endsWith(":2-3"), `${tag}: highlighted line took precedence over selected text`);
    await editor.locator("textarea").press("Escape");
    await editor.waitFor({ state: "hidden" });
  }
  const open = page.locator("aside [data-quick-open]");
  await open.click();
  await search.fill("README");
  await search.press("Control+k");
  check(!(await search.inputValue()) && await search.getAttribute("placeholder") !== placeholder, `${tag}: did not switch to commands`);
  await search.press("Control+p");
  check(await search.getAttribute("placeholder") === placeholder, `${tag}: did not switch back to files`);
  await search.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  check(await open.evaluate((e) => e === document.activeElement), `${tag}: did not return focus to the file tool`);
  if (locale === locales[0]) await delayedFileChecks(page);
  await page.keyboard.press("Control+Shift+e");
  await field.fill(before);
}

/** An old reply from the same directory must not overwrite a newer refresh. */
async function delayedFileChecks(page) {
  await page.evaluate(() => {
    const send = WebSocket.prototype.send;
    window.listings = [];
    window.previews = [];
    window.restoreReads = () => { WebSocket.prototype.send = send; };
    WebSocket.prototype.send = function (data) {
      const request = typeof data === "string" ? JSON.parse(data) : {};
      const respond = (result) => this.onmessage(new MessageEvent("message", {
        data: JSON.stringify({ t: "res", id: request.id, ok: true, result }),
      }));
      if (request.method === "files.list" && !request.params.path) {
        window.listings.push((name) => respond({ path: "", entries: [{ path: name, name, kind: "file" }], truncated: false }));
      } else if (request.method === "files.view") {
        window.previews.push((content) => respond({ path: request.params.path, kind: "text", content, truncated: false, canOpen: true, size: content.length }));
      } else return send.call(this, data);
    };
  });
  const refresh = page.locator("[data-refresh-files]");
  for (const n of [1, 2]) {
    await refresh.click();
    await page.waitForFunction((n) => window.previews.length >= n && window.listings.length >= n, n);
  }
  await page.evaluate(() => {
    window.restoreReads();
    for (const [i, name] of [[1, "fresh.txt"], [0, "old.txt"]]) {
      window.listings[i](name);
      window.previews[i](name);
    }
  });
  await page.waitForTimeout(150);
  check(await page.locator('aside [role=treeitem][title="fresh.txt"]').isVisible(), "Files: an older listing replaced the new one");
  check((await page.locator("aside [data-review-source]").textContent()).trim() === "fresh.txt", "Files: preview out of date after refresh");
  await refresh.click();
  await page.locator('aside [role=treeitem][title="README.md"]').waitFor();
}

async function reviewChecks(page, locale) {
  const tag = `${locale} review`;
  const field = page.locator("main [data-composer]");
  const original = await field.inputValue();
  await field.fill("Keep these words.");
  await page.locator("main [data-git-branch]").click();
  const review = page.locator(".git-review");
  const lines = review.locator("[data-review-code]");
  await lines.first().waitFor();
  await page.locator("main [data-git-branch]").click();
  check(await review.isVisible(), `${tag}: clicking the branch closed Changes`);
  const divider = review.getByRole("separator");
  const share = async () => Number(await divider.getAttribute("aria-valuenow"));
  // Committed files can arrive after the working tree and change the automatic height.
  await review.locator('[role=listbox][aria-busy=false]').waitFor();
  const initial = await share();
  check(initial >= 15 && initial < 38, `${tag}: a short list took the full default height`);
  await divider.click({ position: { x: 15, y: 1 } });
  check(await page.evaluate(() => localStorage.getItem("yume.gitSplit") === null), `${tag}: a click changed the automatic height`);
  await divider.press("ArrowDown");
  check((await share()) === initial + 4, `${tag}: splitter ignored the keyboard`);
  const at = await divider.boundingBox();
  await page.mouse.move(at.x + 15, at.y + 6);
  await page.mouse.down();
  await page.mouse.move(at.x + 15, at.y + 90, { steps: 4 });
  await page.mouse.up();
  const saved = await share();
  check(saved > initial + 10, `${tag}: could not drag the splitter`);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(200);
  check((await share()) === saved, `${tag}: resize lost the chosen split`);
  await divider.dblclick();
  await page.setViewportSize(size);
  await page.waitForTimeout(200);
  check((await share()) === initial && await page.evaluate(() => localStorage.getItem("yume.gitSplit") === null), `${tag}: double click did not restore the automatic split`);
  const expand = page.locator("aside:has(.git-review) > header > button[aria-pressed]").first();
  await expand.click();
  const gutterStops = review.locator('.yume-diff tbody button[tabindex="0"]');
  check(await gutterStops.count() === 1, `${tag}: patch has no keyboard entry or too many`);
  if (await gutterStops.count() === 1) {
    const query = await lines.evaluateAll((rows) => rows.map((row) => row.textContent.trim()).sort((a, b) => b.length - a.length)[0]);
    await codeFindChecks(page, tag, gutterStops, "diff", query);
    await gutterStops.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    check(await gutterStops.count() === 1 && await gutterStops.evaluate((e) => e === document.activeElement), `${tag}: lost the active patch line`);
    check(await review.locator("[data-review-range]").count() === 3, `${tag}: missing patch range highlight`);
    await page.keyboard.press("Enter");
    const keyboardNote = page.locator("[data-review-note]");
    const expected = await lines.evaluateAll((rows) => ":" + rows[0].dataset.new + "-" + rows[2].dataset.new);
    check((await keyboardNote.locator("code").textContent()).endsWith(expected), `${tag}: shift selection did not match the patch`);
    await keyboardNote.locator("textarea").press("Escape");
    await keyboardNote.waitFor({ state: "hidden" });
    check(await gutterStops.evaluate((e) => e === document.activeElement), `${tag}: Escape lost the line number`);
    await page.keyboard.press("End");
    check(await lines.last().evaluate((el) => el.closest("tr").contains(document.activeElement)), `${tag}: End missed the last patch line`);
    await page.keyboard.press("Home");
  }
  const range = await lines.evaluateAll((rows) => {
    const selection = document.createRange();
    selection.setStartBefore(rows[0]);
    selection.setEndAfter(rows[2]);
    getSelection().removeAllRanges();
    getSelection().addRange(selection);
    return `:${rows[0].dataset.new}-${rows[2].dataset.new}`;
  });
  await review.locator("[data-add-comment]").click();
  const editor = page.locator("[data-review-note]");
  const note = editor.locator("textarea");
  check((await editor.locator("code").textContent()).endsWith(range), `${tag}: selected lines missing`);
  await note.fill("Check the contrast.");
  await note.press("Control+Enter");
  await editor.waitFor({ state: "hidden" });
  check(await field.evaluate((el) => el === document.activeElement), `${tag}: review did not return to the message box`);
  const draft = await field.inputValue();
  check(draft.startsWith("Keep these words.\n\n") && draft.includes(range) && draft.endsWith("Check the contrast."), `${tag}: replaced or submitted an existing draft`);
  await review.locator('[data-kind="add"] button').last().click();
  await note.press("Escape");
  check((await field.inputValue()) === draft, `${tag}: cancel changed the draft`);

  const showFile = { en: "Show in Files", fr: "Voir dans Fichiers", de: "In Dateien zeigen", es: "Ver en Archivos" };
  await review.getByRole("button", { name: showFile[locale] }).click();
  const preview = page.locator("section:has([data-review-source])");
  const gutter = preview.locator("[data-review-gutter]").first();
  await gutter.click({ position: { x: 8, y: 20 } });
  check(/:\d+$/.test(await editor.locator("code").textContent()), `${tag}: file line missing from review`);
  await note.fill("Also check this line.");
  await editor.locator("button[type=submit]").click();
  check((await field.inputValue()).startsWith(draft + "\n\n"), `${tag}: the second comment replaced the first`);
  await field.fill(original);
  await page.keyboard.press("Control+Shift+e");
}

/** A second file selection joins an unfinished one and respects the same limit. */
async function attachmentChecks(page, locale) {
  const tag = `${locale} files`;
  const composer = page.locator(`main ${COMPOSER}`);
  const field = composer.locator("[data-composer]");
  const before = await field.inputValue();
  await field.fill("Read these in order");
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (file) {
      FileReader.prototype.readAsDataURL = read;
      window.finishRead = () => read.call(this, file);
    };
  });
  const files = Array.from({ length: 12 }, (_, i) => ({ name: `note-${i}.txt`, mimeType: "text/plain", buffer: Buffer.from("Yume") }));
  const input = composer.locator("input[type=file]");
  await input.setInputFiles(files.slice(0, 6));
  await input.setInputFiles(files.slice(6));
  check(await composer.getByRole("button").last().isDisabled(), `${tag}: send available before the first file`);
  await field.press("Control+s");
  check((await field.inputValue()) === "Read these in order", `${tag}: stashed a partial draft`);
  await page.evaluate(() => window.finishRead());
  await composer.getByRole("alert").waitFor();
  const attached = composer.locator("li span[title]");
  const names = await attached.evaluateAll((els) => els.map((el) => el.title));
  check(names.join() === files.slice(0, 10).map((f) => f.name).join(), `${tag}: attachments out of order or over the limit`);
  check(await composer.getByRole("button").last().isEnabled(), `${tag}: send still disabled after reading`);
  await field.fill("A message long enough to wrap. ".repeat(30));
  // Keep the terminal, the draft and the queue usable together even on a short screen.
  await page.evaluate(async () => {
    const { getState, set, setComposerDraft } = await import("/src/state/store.ts");
    const { activeThreadId: id, queues } = getState();
    setComposerDraft(id, { design: "page" });
    window.restoreQueue = () => set({ queues });
    const notes = Array.from({ length: 10 }, (_, i) => ({ id: "queued" + i, text: "Check " + i, attachments: [] }));
    set({ queues: { ...queues, [id]: notes } });
  });
  const normal = page.viewportSize();
  const queue = page.locator("main [data-queue]");
  for (const [width, height] of [[320, 568], [568, 320], [900, 600]]) {
    await page.setViewportSize({ width, height });
    if (width === 900) {
      await page.keyboard.press("Control+Backquote");
      await page.locator(".xterm-screen").waitFor();
    }
    await page.waitForTimeout(250);
    check(await composer.getByRole("button").last().evaluate((button) => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }), `${tag} at ${width}: toolbar clipped`);
    check(await field.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight <= 1), `${tag} at ${width}: last line clipped`);
    check(await composer.locator("[data-attachments]").evaluate((e) => e.scrollWidth === e.clientWidth && e.clientHeight <= 100), `${tag} at ${width}: file list overflowed`);
    if (width === 320) continue;
    await queue.click();
    const rows = page.getByRole("dialog").locator("li");
    await rows.last().scrollIntoViewIfNeeded();
    check((await rows.count()) === 10 && await rows.last().isVisible(), `${tag} at ${width}: queued messages inaccessible`);
    await page.keyboard.press("Escape");
    await rows.last().waitFor({ state: "hidden" });
  }
  check(await page.locator(".xterm-screen").evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight), `${tag}: terminal clipped`);
  await page.keyboard.press("Control+Backquote");
  await page.setViewportSize(normal);
  await page.evaluate(() => window.restoreQueue());
  await field.fill("/clear-draft");
  await field.press("Enter");
  check((await attached.count()) === 0 && !(await field.inputValue()), `${tag}: clearing left files in the composer`);
  await field.fill(before);
}

/** Switching drafts never submits a message or overwrites what was being typed. */
async function stashChecks(page, locale, touch = false) {
  const tag = `${locale} ${touch ? "phone" : "desktop"} drafts`;
  const field = page.locator("main [data-composer]");
  const before = await field.inputValue();
  const stash = page.locator("main [data-stash]");
  const pick = async (item) => touch ? item.tap() : item.click();
  const first = "Verify the file name";
  const other = "Keep the previous selection";
  await field.fill(first);
  if (touch) await stash.tap();
  else await field.press("Control+s");
  check((await field.inputValue()) === "", `${tag}: stashing did not clear the field`);
  await field.fill(other);
  await pick(stash);
  const option = (text) => page.getByRole("dialog").getByRole("option").filter({ hasText: text });
  await pick(option(first));
  check((await field.inputValue()) === first, `${tag}: could not recover the selected draft`);
  await field.fill("");
  if (touch) {
    await pick(stash);
    await pick(option(other));
  } else {
    await field.press("Control+s");
  }
  check((await field.inputValue()) === other, `${tag}: replacing a draft lost the previous one`);
  await stash.waitFor({ state: "visible" });
  check(!(await stash.getAttribute("aria-haspopup")), `${tag}: recalled drafts stayed in the list`);
  await field.fill(before);
}

/** A short phone with pending approvals. The thread list, Find and the message box stay usable. */
async function phoneChecks(locale) {
  const { page, context } = await open(locale, undefined, { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  try {
    await phoneThreadChecks(page, locale);
  } finally {
    await context.close();
  }
}

async function phoneThreadChecks(page, locale) {
  const requests = page.locator(".thread-rail [role=region] button[aria-expanded]");
  await requests.waitFor();
  const list = page.locator("nav [data-scroll-box]").first();
  check((await list.boundingBox())?.height >= 132, `${locale} phone: fewer than three rows of threads`);
  await requests.tap();
  await page.locator(".thread-rail [data-card]").first().waitFor();
  await requests.tap();

  // Back dismisses model details before Usage, then returns to the thread list.
  await page.getByRole("button", { name: USAGE[locale], exact: true }).tap();
  const usage = page.getByRole("dialog", { name: USAGE[locale], exact: true });
  const model = modelRows(usage).first().locator("button");
  await model.waitFor();
  await page.waitForFunction(() => history.state?.layers > 0);
  const usageDepth = await page.evaluate(() => history.state.layers);
  const detail = page.getByRole("dialog", { name: await model.locator("span").first().innerText(), exact: true });
  await model.tap();
  await detail.waitFor();
  await page.waitForFunction((depth) => history.state?.layers === depth + 1, usageDepth);
  await page.evaluate(() => history.back());
  await detail.waitFor({ state: "detached" });
  check(await usage.isVisible() && await page.evaluate((depth) => history.state?.layers === depth, usageDepth), `${locale} phone: Back skipped Usage`);
  check(await model.evaluate((el) => el === document.activeElement), `${locale} phone: Back did not return to the model`);
  await page.evaluate(() => history.back());
  await usage.waitFor({ state: "detached" });

  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().tap();
  const field = page.locator("main [data-composer]");
  await field.waitFor();
  await stashChecks(page, locale, true);
  await page.keyboard.press("Control+f");
  const search = page.locator("main [role=search] input");
  await search.fill("no matches here");
  await page.waitForFunction(() => history.state?.layers === 2);
  await page.waitForTimeout(200);
  check((await search.boundingBox())?.width >= 90, `${locale} phone: search term squeezed out by the count`);
  await page.evaluate(() => history.back());
  await search.waitFor({ state: "hidden" });
  check(await field.isVisible(), `${locale} phone: Back left the conversation while searching`);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog").getByRole("combobox");
  await palette.waitFor();
  check(await palette.evaluate((e) => e === document.activeElement), `${locale} phone: cannot switch threads from the keyboard`);
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  await field.fill("A long message. ".repeat(35));
  check((await field.boundingBox())?.height <= 200, `${locale} phone: long draft covers the conversation`);
  await page.keyboard.press("Control+n");
  const send = page.locator(".clearing [data-composer] ~ div").last().getByRole("button").last();
  await send.waitFor();
  await page.waitForTimeout(250);
  check(await send.evaluate((button) => {
    const r = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), `${locale} phone: home approval hides Send`);
}

/** Editing must not consume a late clipboard result intended for an older selection. */
async function clipboardChecks(page) {
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  const field = page.locator("main [data-composer]");
  await field.waitFor();
  const before = await field.inputValue();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: (text) => new Promise((resolve) => {
        window.copiedText = text;
        window.finishClipboard = resolve;
      }),
      readText: () => new Promise((resolve) => { window.finishClipboard = resolve; }),
    } });
  });
  const action = async (item) => {
    await field.fill("Select this");
    await field.evaluate((el) => {
      el.setSelectionRange(0, 6);
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await page.locator(`[data-menu-entry="${item}"]`).click();
    await page.waitForFunction(() => window.finishClipboard);
  };
  const finish = async () => {
    await page.evaluate(() => { window.finishClipboard("Late"); delete window.finishClipboard; });
    await page.waitForTimeout(100);
  };
  await action("cut");
  await field.fill("A new draft");
  await finish();
  check(await page.evaluate(() => window.copiedText === "Select"), "clipboard: copied the wrong selection");
  check((await field.inputValue()) === "A new draft", "clipboard: late Cut deleted newer text");
  await action("paste");
  await field.fill("Typed while waiting");
  await finish();
  check((await field.inputValue()) === "Typed while waiting", "clipboard: late Paste replaced newer text");
  await action("paste");
  await field.evaluate((el) => el.setSelectionRange(11, 11));
  await finish();
  check((await field.inputValue()) === "Select this", "clipboard: Paste went to a stale selection");
  await action("cut");
  const branch = page.locator("main [data-git-branch]");
  await branch.focus();
  await finish();
  check((await field.inputValue()) === "Select this" && await branch.evaluate((el) => el === document.activeElement), "clipboard: Cut took focus back after a move");
  await action("paste");
  await finish();
  check((await field.inputValue()) === "Late this", "clipboard: an ordinary Paste no longer works");
  await action("cut");
  await finish();
  check((await field.inputValue()) === " this", "clipboard: an ordinary Cut no longer works");
  await page.evaluate(() => { delete navigator.clipboard; });
  const message = page.locator("[data-message]").filter({ hasText: "terminal-theme.ts" }).first();
  const selectReply = async () => {
    await message.evaluate((el) => {
      const match = [...el.querySelectorAll("code")].find((item) => item.textContent.includes("terminal-theme.ts"));
      getSelection().selectAllChildren(match);
      match.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await page.locator('[data-menu-entry="quote"]').waitFor();
  };
  await field.fill("Keep  ");
  await selectReply();
  await page.locator('[data-menu-entry="quote"]').click();
  check((await field.inputValue()) === "Keep  \n\n> terminal-theme.ts\n\n", "clipboard: Quote damaged whitespace or lost the selected words");
  check(await field.evaluate((el) => el === document.activeElement && el.selectionStart === el.value.length), "clipboard: Quote lost the caret");
  await selectReply();
  await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    const id = getState().activeThreadId;
    window.undoSending = () => set({ sending: { ...getState().sending, [id]: undefined } });
    set({ sending: { ...getState().sending, [id]: "sending" } });
  });
  const held = await field.inputValue();
  await page.locator('[data-menu-entry="quote"]').click();
  check((await field.inputValue()) === held, "clipboard: Quote wrote into a draft during submission");
  await page.evaluate(() => window.undoSending());
  await field.fill(before);
}

async function terminalChecks(page) {
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    set({ projects: getState().projects.map((p) => ({ ...p, setup: { ...p.setup, run: "echo hello" } })) });
    const send = WebSocket.prototype.send;
    window.terminalRequests = [];
    window.terminalResizes = [];
    let firstList = true;
    WebSocket.prototype.send = function (data) {
      if (firstList && typeof data === "string" && data.includes('"terminal.list"')) {
        firstList = false;
        const { id } = JSON.parse(data);
        const reply = { t: "res", id, ok: false, error: { code: "conflict", message: "Failed to read shells" } };
        queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(reply) })));
        return;
      }
      if (typeof data === "string" && data.includes('"terminal.open"')) {
        window.terminalRequests.push(() => send.call(this, data));
        return;
      }
      if (typeof data === "string" && data.includes('"terminal.resize"')) {
        window.terminalResizes.push(() => send.call(this, data));
        return;
      }
      return send.call(this, data);
    };
    window.releaseShell = () => {
      for (const start of window.terminalRequests) start();
    };
    window.releaseSize = () => {
      WebSocket.prototype.send = send;
      for (const resize of window.terminalResizes) resize();
    };
  });
  await page.keyboard.press("Control+Backquote");
  await page.locator("[data-terminal-refresh]").waitFor();
  check(await page.evaluate(() => window.terminalRequests.length === 0), "terminal: list failure started an unknown shell");
  await page.locator("[data-terminal-refresh]").click();
  await page.waitForFunction(() => window.terminalRequests.length);
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(300);
  await page.evaluate(() => window.releaseShell());
  const run = page.locator('button[title="echo hello"]');
  await page.waitForFunction(() => window.terminalResizes.length);
  check(await run.isDisabled(), "terminal: enabled input before resizing the newly opened shell");
  await page.evaluate(() => window.releaseSize());
  await page.locator('button[title="echo hello"]:enabled').waitFor();
  check(await page.evaluate(() => window.terminalRequests.length === 1), "terminal: opened the same shell twice");
  check(await page.locator(".xterm-screen").evaluate((screen) => screen.clientWidth <= screen.closest(".yume-term").clientWidth), "terminal: old width after resize");
  const input = page.locator(".xterm-helper-textarea");
  await input.focus();
  await page.evaluate(() => {
    const send = WebSocket.prototype.send;
    window.archiveAttempted = false;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && data.includes('"threads.settle"')) {
        window.archiveAttempted = true;
        return;
      }
      return send.call(this, data);
    };
    window.restoreSend = () => { WebSocket.prototype.send = send; };
  });
  await page.keyboard.press("Control+Shift+A");
  check(!await page.evaluate(() => window.archiveAttempted), "terminal: tried to archive the thread while typing in its shell");
  await page.evaluate(() => window.restoreSend());
  const tab = (n) => page.locator(`[data-terminal-slot="${n}"]`);
  const add = page.locator("[data-terminal-add]");
  const ready = async (n) => {
    await page.locator(`[data-terminal-slot="${n}"][aria-selected="true"]`).waitFor();
    await page.locator('button[title="echo hello"]:enabled').waitFor();
  };
  const sent = (n) => page.waitForFunction((marker) => document.querySelector(".xterm-rows")?.textContent.includes(marker), "tab-check-" + n);
  for (let n = 1; n <= 4; n++) {
    if (n > 1) await add.click();
    await ready(n);
    await input.focus();
    await page.keyboard.type(`echo tab-check-${n}\r`);
    await sent(n);
  }
  check(await add.isDisabled(), "terminal: offered a fifth shell");
  await page.keyboard.type(Array.from({ length: 18 }, (_, i) => "echo scroll-" + i + "\r").join(""));
  const rows = page.locator(".xterm-rows");
  await page.waitForFunction(() => document.querySelector(".xterm-rows")?.textContent.includes("scroll-17"));
  await page.keyboard.press("Control+Shift+Home");
  await sent(4);
  check(!(await rows.textContent()).includes("scroll-17"), "terminal: Home did not jump to the beginning");
  await page.keyboard.press("Control+Shift+End");
  await page.waitForFunction(() => document.querySelector(".xterm-rows")?.textContent.includes("scroll-17"));
  check(!(await rows.textContent()).includes("tab-check-4"), "terminal: End did not return to the prompt");
  await page.keyboard.press("Control+Shift+A");
  await page.locator(".xterm-screen").click({ button: "right" });
  check(await page.locator('[data-menu-entry="quote"]').isVisible(), "terminal: did not select retained output");
  await page.keyboard.press("Escape");
  await input.focus();
  for (const [key, index] of [["BracketRight", 1], ["BracketLeft", 4], ["BracketLeft", 3]]) {
    await page.keyboard.press("Control+Alt+" + key);
    await ready(index);
    check(await input.evaluate((e) => e === document.activeElement), "terminal: shortcut lost shell focus on tab " + index);
  }
  await tab(2).click();
  await ready(2);
  await sent(2);
  // A second viewer controls the grid until this one explicitly fits it back to its own panel.
  const dimensions = () => page.locator(".xterm-screen").boundingBox();
  const originalSize = await dimensions();
  const remoteSize = (cols, rows) => page.evaluate(async ({ cols, rows }) => {
    const { call, getState } = await import("/src/state/store.ts");
    const list = await call("terminal.list", { threadId: getState().activeThreadId });
    const { terminalId } = list.find((shell) => shell.slot === 2);
    await call("terminal.resize", { terminalId, cols, rows });
  }, { cols, rows });
  const fit = page.locator("[data-terminal-fit]");
  await remoteSize(30, 8);
  await fit.waitFor();
  await page.waitForTimeout(200);
  check((await dimensions()).width < originalSize.width, "terminal: took control back from the phone");
  await remoteSize(180, 32);
  await page.waitForTimeout(200);
  check(await page.locator(".yume-term > div").evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    el.scrollTop = el.scrollHeight;
    return el.scrollLeft > 0 && el.scrollTop > 0;
  }), "terminal: remote output clipped without scrolling");
  await fit.click();
  await fit.waitFor({ state: "hidden" });
  await page.waitForTimeout(200);
  const ownSize = await dimensions();
  check(ownSize.width === originalSize.width && ownSize.height === originalSize.height, "terminal: fitting did not restore the local grid");
  const prompt = page.locator("main [data-composer]");
  const originalDraft = await prompt.inputValue();
  await prompt.fill("What happened?");
  const screen = page.locator(".xterm-screen");
  await screen.click({ button: "right" });
  await page.locator('[data-menu-entry="all"]').click();
  await screen.click({ button: "right" });
  await page.locator('[data-menu-entry="quote"]').click();
  const quoted = await prompt.inputValue();
  check(quoted.startsWith("What happened?\n\n>") && quoted.includes("tab-check-2") && !/tab-check-[134]/.test(quoted),
    "terminal: Quote lost the draft or mixed terminal tabs");
  check(await prompt.evaluate((el) => el === document.activeElement && el.selectionStart === el.value.length),
    "terminal: Quote did not return to the message box");
  await prompt.fill(originalDraft);
  await page.locator("[data-terminal-hide]").click();
  await input.waitFor({ state: "detached" });
  await page.keyboard.press("Control+Backquote");
  await ready(2);
  await sent(2);
  check(!/tab-check-[134]/.test(await page.locator(".xterm-rows").textContent()), "terminal: another tab leaked into the scrollback");
  const firstScreen = await input.elementHandle();
  await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    set({ connection: { ...getState().connection } });
  });
  await firstScreen.waitForElementState("hidden");
  await ready(2);
  await sent(2);
  check(!/tab-check-[134]/.test(await page.locator(".xterm-rows").textContent()), "terminal: reconnected to another tab");
  // A phone can replace the selected shell, close it, or stop all the shells during a disconnect.
  for (const slots of [[2], [1], []]) {
    await input.focus();
    await page.evaluate(async (slots) => {
      const { getState, set } = await import("/src/state/store.ts");
      const send = WebSocket.prototype.send;
      window.shellChanges = [];
      window.undoTerminalFault = () => { WebSocket.prototype.send = send; };
      WebSocket.prototype.send = function (data) {
        const { method, id } = typeof data === "string" ? JSON.parse(data) : {};
        let reply;
        if (method === "terminal.list") {
          reply = { ok: true, result: slots.map((slot) => ({ slot, terminalId: "other-" + slot, shell: "/bin/sh" })) };
        } else if (method === "terminal.open" || method === "terminal.resize" || method === "terminal.input") {
          window.shellChanges.push(method);
          reply = { ok: false, error: { code: "conflict", message: "Wrong shell" } };
        } else return send.call(this, data);
        queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", {
          data: JSON.stringify({ t: "res", id, ...reply }),
        })));
      };
      set({ connection: { ...getState().connection } });
    }, slots);
    const refresh = page.locator("[data-terminal-refresh]:enabled");
    await refresh.waitFor();
    check(await page.evaluate(() => window.shellChanges.length === 0), "terminal: tried another shell after reconnect with slots " + slots);
    check(!await input.count(), "terminal: still accepting input after the shell changed");
    await page.evaluate(() => window.undoTerminalFault());
    await refresh.click();
    await ready(2);
    await sent(2);
  }
  await page.keyboard.press("Control+Shift+E");
  await page.waitForTimeout(300);
  check(await page.locator("[data-terminal-panel] header").evaluate((e) => e.scrollWidth === e.clientWidth), "terminal: tab strip overflowed");
  const stop = page.locator("[data-terminal-stop]");
  const confirm = page.locator("[data-terminal-confirm]");
  await stop.click();
  await confirm.waitFor();
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  check(await tab(2).isVisible(), "terminal: cancel stopped the shell");
  for (const n of [2, 4, 3]) {
    await tab(n).click();
    await ready(n);
    if (n === 4) await page.waitForFunction(() => document.querySelector(".xterm-rows")?.textContent.includes("scroll-17"));
    else await sent(n);
    await stop.click();
    await confirm.click();
    await tab(n).waitFor({ state: "hidden" });
  }
  await ready(1);
  await sent(1);
  check(await add.isEnabled(), "terminal: no free slot after stopping extra shells");
  await page.keyboard.press("Control+Shift+E");
  await prompt.fill("What happened?");
  const file = "apps/desktop/src/lib/terminal-theme.ts";
  const place = file + ":7:3";
  await input.focus();
  await page.keyboard.type("echo " + place + "\r");
  const output = page.locator(".xterm-rows > div span").filter({ hasText: place }).last();
  await output.waitFor();
  const area = await output.boundingBox();
  const x = area.x + area.width / 2;
  const y = area.y + area.height / 2;
  await page.mouse.move(x, y);
  await page.locator(".xterm-cursor-pointer").first().waitFor();
  await page.mouse.click(x, y);
  await page.locator("aside [data-file-line='7']").waitFor();
  check(await page.locator('aside [role=treeitem][aria-selected=true]').getAttribute("title") === file, "terminal: opened the wrong source file");
  check(await prompt.inputValue() === "What happened?", "terminal: navigating to a file changed the draft");
  await page.keyboard.press("Control+Shift+E");
  await page.locator("aside [data-file-line]").waitFor({ state: "hidden" });
  await ready(1);
  await prompt.fill(originalDraft);
  // A directory can be replaced while its shell still exists. Do not lose the way to stop it.
  await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    const send = WebSocket.prototype.send;
    window.closedSessions = [];
    window.undoTerminalFault = () => { WebSocket.prototype.send = send; };
    WebSocket.prototype.send = function (data) {
      const { method, id, params } = typeof data === "string" ? JSON.parse(data) : {};
      if (method === "terminal.close") window.closedSessions.push(params.terminalId);
      if (method !== "terminal.open") return send.call(this, data);
      window.failedSession = params.expectedTerminalId;
      const error = { code: "conflict", message: "Terminal folder changed" };
      queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({ t: "res", id, ok: false, error }),
      })));
    };
    set({ connection: { ...getState().connection } });
  });
  const refresh = page.locator("[data-terminal-refresh]:enabled");
  await refresh.waitFor();
  check(await stop.isVisible(), "terminal: cannot stop a shell with a replaced folder");
  if (await stop.isVisible()) {
    await stop.click();
    await confirm.waitFor();
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "hidden" });
    check(await page.evaluate(() => !window.closedSessions.length), "terminal: cancelled stop still killed the detached shell");
    await stop.click();
    await confirm.click();
    await input.waitFor({ state: "detached" });
    check(await page.evaluate(() => window.failedSession && window.closedSessions.length === 1 && window.closedSessions[0] === window.failedSession),
      "terminal: stop targeted another shell");
    await page.evaluate(() => window.undoTerminalFault());
    await page.keyboard.press("Control+Backquote");
  } else {
    await page.evaluate(() => window.undoTerminalFault());
    await refresh.click();
  }
  await ready(1);
  await input.focus();
  await page.keyboard.type("exit\r");
  await page.locator('button[title="echo hello"]:disabled').waitFor();
  check(await run.isDisabled(), "terminal: Run still enabled after exit");
  await page.keyboard.press("Enter");
  await page.locator('button[title="echo hello"]:enabled').waitFor();
  check(await input.evaluate((e) => e === document.activeElement), "terminal: Enter lost focus on restart");
  await page.keyboard.type("exit\r");
  await page.locator('button[title="echo hello"]:disabled').waitFor();
}

async function historyChecks(page) {
  const live = page.locator(".git-review [aria-selected=true]");
  const previous = await live.getAttribute("data-radio");
  await page.locator("[data-open-history]").click();
  const history = page.locator("[data-git-history]");
  const search = history.locator("input");
  const commits = history.locator("[data-commit]");
  await commits.first().waitFor();
  check((await commits.count()) <= 100, "history: log exceeded its bound");
  const hash = await commits.first().getAttribute("data-commit");
  await search.fill("missing-commit-375194025");
  check(!(await commits.count()), "history: ignored the search");
  await search.fill(hash);
  check((await commits.count()) === 1, "history: did not find the full commit hash");
  await search.press("Enter");
  await history.locator(".git-review .yume-diff").waitFor();
  check(!(await history.locator("[data-radio^='false:'], input[type=checkbox]").count()), "history: commit has editable files");
  await history.getByRole("option").first().focus();
  await page.keyboard.press("Escape");
  await search.waitFor();
  check((await search.inputValue()) === hash, "history: returning lost the search");
  check(await commits.first().evaluate((el) => el === document.activeElement), "history: returning lost the selected commit");
  await page.keyboard.press("Escape");
  check((await search.inputValue()) === "", "history: Escape did not clear the search");
  await page.keyboard.press("Escape");
  await history.waitFor({ state: "hidden" });
  check((await live.getAttribute("data-radio")) === previous, "history: the old diff replaced the working file");
  for (const via of ["branch", "palette", "shortcut"]) {
    await page.locator("[data-open-history]").click();
    await commits.first().click();
    await history.locator(".git-review .yume-diff").waitFor();
    if (via === "branch") await page.locator("[data-git-branch]").click();
    if (via === "shortcut") await page.keyboard.press("Control+Shift+g");
    if (via === "palette") {
      await page.keyboard.press("Control+k");
      const box = page.getByRole("dialog").getByRole("combobox");
      await box.fill("> git");
      await box.press("Enter");
      await box.waitFor({ state: "hidden" });
    }
    await history.waitFor({ state: "hidden" });
    check((await live.getAttribute("data-radio")) === previous, `history: opening Changes via ${via} missed the working file`);
  }
}

async function commitChecks(page) {
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  await page.keyboard.press("Control+Shift+G");
  const list = page.getByRole("listbox").filter({ has: page.locator("[data-radio^='false:']") });
  const pending = list.locator("[data-radio^='false:']");
  await pending.first().waitFor();
  const files = await pending.count();
  check((await list.getByRole("option", { checked: true }).count()) === 0, "commit: files can be picked before the form is open");

  await page.locator("[aria-pressed]", { hasText: "Commit" }).click();
  const form = page.locator("form", { has: page.locator("button[type=submit]", { hasText: "Commit" }) });
  const all = form.getByRole("checkbox");
  const commit = form.locator("button[type=submit]");
  const checked = () => pending.and(page.getByRole("option", { checked: true })).count();
  await form.locator("input:not([type=checkbox])").fill("Keep one file");
  check((await checked()) === files, "commit: a file is left out at first");
  await all.uncheck();
  check((await checked()) === 0 && (await commit.isDisabled()), "commit: possible without a file");
  await list.locator("input[type=checkbox]").first().check();
  check((await checked()) === 1 && (await all.evaluate((box) => box.indeterminate)), "commit: one file picked with the mouse is not the only one");
  await pending.first().focus();
  await page.keyboard.press("Space");
  check((await checked()) === 0, "commit: Space does not leave the file out");
  await page.keyboard.press("Space");
  const review = page.locator("aside:has(.git-review) header > button[aria-pressed]").first();
  await review.click();
  check(!(await page.locator("main").isVisible()), "review: conversation still occupies space");
  await review.click();
  check(await page.locator("main").isVisible(), "review: conversation did not return");
  check((await checked()) === 1, "review: lost partial selection");
  check((await form.locator("input:not([type=checkbox])").inputValue()) === "Keep one file", "review: lost commit draft");
  await page.keyboard.press("Control+Shift+e");
  await form.waitFor({ state: "detached" });
  await page.keyboard.press("Control+Shift+g");
  await page.locator("[aria-pressed]", { hasText: "Commit" }).click();
  check((await checked()) === 1 && await all.evaluate((box) => box.indeterminate), "commit: visiting Files checked excluded paths");
  check((await form.locator("input:not([type=checkbox])").inputValue()) === "Keep one file", "commit: visiting Files lost the message");
  if (process.env.YUME_CHECK_SHOT) await page.screenshot({ path: process.env.YUME_CHECK_SHOT });
  await commit.click();
  await form.waitFor({ state: "detached" });
  await page.waitForTimeout(1000);
  check((await pending.count()) === files - 1, `commit: ${await pending.count()} files left out of ${files}, instead of all but one`);
  await historyChecks(page);
}

{
  const { context, page } = await open("en");
  await gitConfirmationChecks(page, check);
  await context.close();
}

{
  const { context, page } = await open("en");
  await mentionChecks(page, check);
  await context.close();
}

// Expanded Git hides the conversation, including its inline approval and background stack.
{
  const { context, page } = await open("en");
  const threads = page.getByRole("navigation");
  await threads.getByRole("button", { name: RUNNING_THREAD }).first().click();
  const inline = page.locator("main [data-approval-pending]").first();
  await inline.waitFor();
  await page.keyboard.press("Control+Shift+G");
  await page.getByRole("button", { name: "Expand review" }).click();
  const requests = page.getByRole("region", { name: "Requests waiting for your answer" });
  const current = requests.getByRole("group", { name: RUNNING_THREAD });
  await current.waitFor({ timeout: 5000 });
  check(await current.getByRole("button", { name: "Allow once" }).isEnabled(), "review: cannot allow the current request");
  check(await current.getByRole("button", { name: "Deny" }).isEnabled(), "review: cannot deny the current request");
  // A card ignores clicks for the first 400 ms to guard against accidental answers.
  await page.waitForTimeout(450);
  await current.getByRole("button", { name: "Open", exact: true }).click();
  await inline.waitFor({ timeout: 5000 });
  check(await page.getByRole("button", { name: "Expand review" }).isVisible(), "review: Open did not restore the same thread");
  await threads.getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  await page.getByRole("button", { name: "Expand review" }).click();
  const background = requests.getByRole("group", { name: "Night tokens" });
  await background.waitFor({ timeout: 5000 });
  check(await background.isVisible(), "review: hidden background request");
  await context.close();
}

// Keep the star request pending while checking focus and dismissal. Never contact GitHub.
{
  const { context, page } = await open("en");
  await page.evaluate(async () => {
    const { DaemonClient } = await import("/src/lib/daemon-client.ts");
    const { promptAccepted } = await import("/src/state/store.ts");
    const call = DaemonClient.prototype.call;
    DaemonClient.prototype.call = function (method, params, timeout) {
      if (method !== "github.yumeStar") return call.call(this, method, params, timeout);
      if (params.action === "check") return Promise.resolve(false);
      return new Promise((resolve) => { window.finishStar = () => resolve(false); });
    };
    window.open = () => null;
    for (let i = 0; i < 3; i++) promptAccepted();
  });
  const invite = page.getByRole("complementary", { name: "Enjoying Yume?" });
  await invite.getByRole("button", { name: "Star on GitHub" }).click();
  await page.waitForFunction(() => Boolean(window.finishStar));
  for (const name of ["Later", "Close"]) {
    check(await invite.getByRole("button", { name, exact: true }).isDisabled(), `${name} enabled during star request`);
  }
  await page.evaluate(() => window.dispatchEvent(new Event("yume:shortcuts")));
  await page.locator('[aria-modal="true"]').first().waitFor();
  check(!(await invite.isVisible()), "Star invitation visible over shortcuts");
  await page.keyboard.press("Escape");
  await invite.getByRole("button", { name: "Adding your star…" }).waitFor();
  await page.evaluate(() => window.finishStar());
  const link = invite.getByRole("link");
  await link.waitFor();
  check((await link.getAttribute("href")) === "https://github.com/LeVraiMattokDev/yume", "Missing manual star link");
  check(await page.evaluate(() => localStorage.getItem("yume.githubStar") !== "done"), "Blocked popup stopped future invitations");
  await invite.getByRole("button", { name: "Later" }).click();
  await invite.waitFor({ state: "hidden" });
  await context.close();
}

async function checkSkyHeader(sheet, tag, switchToSky = false) {
  const { flush, square, overflow } = await sheet.evaluate(async (el, switchToSky) => {
    if (switchToSky) {
      // Measure in the mutation microtask, before a browser round trip can hide a one-frame inset.
      const { set } = await import("/src/state/store.ts");
      const root = el.closest("[data-chat-background]");
      await new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (root.dataset.chatBackground !== "sky") return;
          observer.disconnect();
          clearTimeout(timeout);
          resolve();
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(new Error("Sky background was never applied"));
        }, 5000);
        observer.observe(root, { attributeFilter: ["data-chat-background"] });
        set({ chatBackground: "sky" });
      });
    }
    const main = el.closest("main");
    const header = el.querySelector(":scope > header");
    const panel = main.getBoundingClientRect();
    const rect = header.getBoundingClientRect();
    const scroll = el.querySelector(".chat-messages").parentElement;
    return {
      flush: Math.abs(rect.top) < 0.5 && Math.abs(rect.left - panel.left) < 0.5 && Math.abs(rect.width - panel.width) < 0.5,
      square: [el, header].every((node) => {
        const style = getComputedStyle(node);
        return parseFloat(style.borderTopLeftRadius) === 0 && parseFloat(style.borderTopRightRadius) === 0;
      }),
      overflow: [document.documentElement, document.body, main, el, scroll].some((node) => node.scrollWidth > node.clientWidth),
    };
  }, switchToSky);
  check(flush && square, `${tag}: sky header must be square and span the panel at the top of the screen`);
  check(!overflow, `${tag}: horizontal overflow in the sky conversation`);
}

// Exercise both kinds of neighbours with real touch actions and a nested code scroller.
{
  const { context, page } = await open("en", null, {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce",
  });
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().tap();
  const sheet = page.locator(".conversation-sheet");
  await sheet.locator(".chat-messages > [data-message]").nth(1).waitFor();
  await page.evaluate(async () => {
    const { getState, set } = await import("/src/state/store.ts");
    const { activeThreadId: id, messages } = getState();
    const [user, reply] = messages[id];
    const next = { ...reply, id: "sky-follow-up", parts: [{ kind: "text", text: "~~~js\nconst n = 1;\n~~~" }] };
    set({ messages: { ...messages, [id]: [user, reply, next] }, chatBackground: "solid" });
  });
  await sheet.locator('[data-message="sky-follow-up"] pre.yume-scroll').waitFor();
  for (const [width, height, top, side, bottom] of [[390, 844, 47, 0, 34], [844, 390, 0, 47, 21]]) {
    const tag = `phone sky at ${width}px`;
    await page.setViewportSize({ width, height });
    await page.evaluate(({ top, side, bottom }) => {
      for (const [edge, value] of Object.entries({ top, left: side, right: side, bottom })) {
        document.documentElement.style.setProperty(`--safe-${edge}`, `${value}px`);
      }
    }, { top, side, bottom });
    const layout = async (chatBackground) => {
      if (chatBackground === "sky") {
        await checkSkyHeader(sheet, `${tag} immediately after switching`, true);
      } else {
        await page.evaluate(async () => (await import("/src/state/store.ts")).set({ chatBackground: "solid" }));
      }
      await waitForChatLayout(page, chatBackground);
      return sheet.evaluate((el) => {
        const box = (selector) => {
          const { left, width } = el.querySelector(selector).getBoundingClientRect();
          return [left, width];
        };
        return {
          composer: box(".thread-footer [data-popover-edge]"),
          message: box(".chat-messages > [data-message]"),
          code: getComputedStyle(el.querySelector('[data-message="sky-follow-up"] pre.yume-scroll')).padding,
        };
      });
    };
    const solid = await layout("solid");
    const sky = await layout("sky");
    check(JSON.stringify(sky) === JSON.stringify(solid), `${tag}: composer, message or code padding shifted from Solid`);
    await checkSkyHeader(sheet, tag);
    check(await sheet.evaluate((el, { top, side }) => {
      const header = el.querySelector(":scope > header");
      return [...header.children].every((child) => {
        const rect = child.getBoundingClientRect();
        return rect.top >= top && rect.left >= side && rect.right <= innerWidth - side;
      });
    }, { top, side }), `${tag}: header controls under a cutout`);
    const gaps = await sheet.evaluate((el) => {
      const [user, first, next] = el.querySelectorAll(".chat-messages > [data-message]");
      const actions = user.querySelector(".message-actions").getBoundingClientRect();
      const bubbleTop = (row) => row.getBoundingClientRect().top + parseFloat(getComputedStyle(row, "::before").top);
      const firstBottom = first.getBoundingClientRect().bottom - parseFloat(getComputedStyle(first, "::before").bottom);
      return [bubbleTop(first) - actions.bottom, bubbleTop(next) - firstBottom];
    });
    check(gaps[0] >= 0, `${tag}: gap after touch actions is ${gaps[0]}px`);
    check(gaps[1] >= 0, `${tag}: gap between replies is ${gaps[1]}px`);
  }
  await context.close();
}

// The sheet changes under Settings, while replies keep their original paper.
{
  const { context, page } = await open("en");
  await page.getByRole("navigation").getByRole("button", { name: /^xterm\.js terminal panel/ }).first().click();
  const sheet = page.locator(".conversation-sheet");
  const reply = sheet.locator(".chat-messages > [data-message]").nth(1);
  const background = (item) => item.evaluate((el) => getComputedStyle(el).backgroundColor);
  await waitForChatLayout(page, "solid");
  const paper = await background(sheet);
  const composer = sheet.locator(".thread-footer [data-popover-edge]");
  const solidComposer = await composer.boundingBox();
  const header = sheet.locator(":scope > header");
  await reply.waitFor();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Theme sky" }).click();
  await waitForChatLayout(page, "sky");
  const skyComposer = await composer.boundingBox();
  check(Math.abs(skyComposer.x - solidComposer.x) < 0.5 && Math.abs(skyComposer.width - solidComposer.width) < 0.5,
    "The sky composer moved relative to Solid");
  check(await background(sheet) !== paper, "The chat did not reveal the sky");
  check(await sheet.evaluate((el) => getComputedStyle(el).boxShadow === "none"), "The sky has a sheet shadow");
  check(await sheet.locator(".thread-footer").evaluate((footer) => {
    const composer = footer.querySelector("[data-popover-edge]");
    return getComputedStyle(footer).backgroundColor === "rgba(0, 0, 0, 0)" &&
      composer && footer.getBoundingClientRect().bottom - composer.getBoundingClientRect().bottom >= 8;
  }), "The sky composer lost its bottom gap");
  check(await reply.evaluate((el) => getComputedStyle(el, "::before").backgroundColor) === paper, "The reply lost its paper over the sky");
  check(await reply.evaluate((el) => {
    const style = getComputedStyle(el, "::before");
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return -parseFloat(style.left) >= rem && -parseFloat(style.top) >= 0.75 * rem;
  }), "Sky replies need room around the text and tool rows");
  const replyText = (el) => { const r = el.querySelector(".group\\/msg") ?? el.firstElementChild; const b = r.getBoundingClientRect(); return [b.left, b.width]; };
  const skyText = await reply.evaluate(replyText);
  await page.getByRole("radio", { name: "Solid color" }).click();
  await waitForChatLayout(page, "solid");
  check(await background(sheet) === paper, "The solid chat background was not restored");
  check(await reply.evaluate((el, [left, width]) => { const r = el.querySelector(".group\\/msg") ?? el.firstElementChild; const b = r.getBoundingClientRect(); return Math.abs(b.left - left) < 0.5 && Math.abs(b.width - width) < 0.5; }, skyText), "Switching the chat background moved the reply text");
  const rail = page.locator(".clairiere > :first-child");
  for (const theme of ["day", "sunrise", "sunset", "dusk", "mist"]) {
    await page.locator(`#settings-appearance [data-radio="${theme}"]`).click();
    await page.locator(`html[data-theme="${theme}"]`).waitFor();
    await waitForChatLayout(page, "solid");
    const solid = await background(rail);
    await page.getByRole("radio", { name: "Theme sky" }).click();
    await waitForChatLayout(page, "sky");
    const veil = await background(rail);
    await checkSkyHeader(sheet, theme);
    check(veil.startsWith("rgba(") && veil !== "rgba(0, 0, 0, 0)" && await background(header) === veil, `${theme}: mismatched sky veils`);
    check(await sheet.evaluate((el) => {
      const main = el.closest("main");
      const strip = getComputedStyle(main, "::before");
      return strip.content === "none" &&
        getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)" &&
        getComputedStyle(main.parentElement, "::before").maskImage === "none";
    }), `${theme}: keep sky clear around the sheet`);
    await page.getByRole("radio", { name: "Solid color" }).click();
    await waitForChatLayout(page, "solid");
    check(solid.startsWith("rgb(") && await background(rail) === solid && await background(header) === await background(sheet), `${theme}: solid surfaces were not restored`);
  }
  await page.evaluate(async () => {
    const { set, togglePanel } = await import("/src/state/store.ts");
    set({ chatBackground: "sky" });
    togglePanel("tools", true);
  });
  const tools = page.locator(".clairiere > main + div");
  await tools.locator(":scope > [role=separator]").waitFor();
  await waitForChatLayout(page, "sky");
  const gutter = await tools.evaluate((panel) => {
    const main = panel.previousElementSibling;
    const header = main.querySelector(".conversation-sheet > header");
    return panel.getBoundingClientRect().left - header.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight);
  });
  check(Math.abs(gutter) < 0.5, "The sky header must leave the Tools gutter clear");
  await context.close();
}

// The device preference survives a reload and is shared with the narrow shell.
{
  const { context, page } = await open("en");
  const moon = page.getByRole("button", { name: /^Moon:/ });
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const widget = page.getByRole("switch", { name: "Moon phase widget" });
  check((await moon.count()) === 0, "Moon visible on a fresh install");
  await settings.click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  await widget.click();
  await page.reload();
  await settings.waitFor();
  check(await moon.isVisible(), "Moon preference lost after reload");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".clairiere").waitFor({ state: "hidden" });
  if (!(await page.locator(".thread-rail").isVisible())) await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await page.locator(".thread-rail").waitFor();
  await moon.waitFor();
  check(await moon.isVisible(), "Moon missing from the phone list");
  await page.setViewportSize({ width: 1440, height: 900 });
  await settings.click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  await widget.click();
  await page.keyboard.press("Escape");
  await settings.waitFor();
  check((await moon.count()) === 0, "Moon still mounted after disabling");
  await context.close();
}

// The painted edge moves every minute, even when the rounded percentage stays the same.
{
  const { context, page } = await open("en", new Date("2026-12-29T12:00:00Z"));
  const moon = page.getByRole("button", { name: /^Moon:/, expanded: false });
  const edge = () => moon.locator("clipPath path").getAttribute("d");
  let previous = await edge();
  for (const minute of [1, 2]) {
    await page.clock.fastForward(59_999);
    check((await edge()) === previous, `Closed Moon icon changed before minute ${minute}`);
    await page.clock.fastForward(1);
    const current = await edge();
    check(current !== previous, `Closed Moon icon did not refresh at minute ${minute}`);
    previous = current;
  }
  await context.close();
}

for (const locale of locales) {
  const { context, page } = await open(locale);
  const composer = page.locator(COMPOSER);
  const [design, agent, effort, mode] = [0, 1, 2, 3].map((n) => composer.locator('button[aria-haspopup="dialog"]').nth(n));

  // Home: a new thread, a message typed.
  await page.keyboard.press("Control+n");
  await page.waitForTimeout(400);
  const sky = page.locator(".yume-sky-in").last();
  await sky.waitFor();
  for (const [width, height] of [[900, 600], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    if (width === 900) {
      await page.locator("[data-card]:visible").first().waitFor({ state: "hidden" });
      check(await page.locator(".workspace").isVisible(), `${locale} home: workspace hidden behind approvals`);
    }
    const bounds = await sky.boundingBox();
    check(bounds?.width === width && bounds.height === height, `${locale} home: painting clipped at ${width}px`);
    const clear = await page.locator(".clearing, .thread-rail").evaluateAll((surfaces) =>
      surfaces.length === 2 && surfaces.every((el) => {
        const style = getComputedStyle(el);
        return style.backgroundColor === "rgba(0, 0, 0, 0)" && style.backgroundImage === "none";
      }),
    );
    check(clear, `${locale} home: opaque surface over the painting`);
  }
  await composer.locator("textarea").fill("Add a search panel to threads");
  await fullAccess(page, mode);
  await toolbarChecks(page, locale, "home");
  await composer.locator("textarea").fill("@Momo find me a lantern");
  check(!(await agent.isVisible()), `${locale} home: a message to a Baku still offers an agent`);
  await toolbarChecks(page, locale, "to a Baku");
  await composer.locator("textarea").fill("Add a search panel to threads");
  await design.click();
  await page.getByRole("option").first().click();
  await closed(page);
  await pickerChecks(page, locale, "design", design);
  await pickerChecks(page, locale, "agent", agent, { columns: true });
  await pickerChecks(page, locale, "effort", effort);
  await pickerChecks(page, locale, "mode", mode);
  // The project picker sits above the composer, outside it.
  await pickerChecks(page, locale, "project", page.locator(`main button[aria-haspopup="dialog"]:not(${COMPOSER} *)`).first(), { choose: false });
  const footer = page.locator("aside footer button");
  check(await footer.count() === 2, `${locale}: expected only Usage and Settings in the footer`);
  await footer.last().click();
  await page.locator("#settings-tab-connection").click();
  await panelChecks(page, locale, "connection", page.locator('#settings-connection button[aria-haspopup="dialog"]'));
  await page.keyboard.press("Escape");
  await closed(page);

  // A turn running, a new message typed: Queue, Steer and Stop.
  await page.getByRole("navigation").getByRole("button", { name: RUNNING_THREAD }).first().click();
  await page.waitForTimeout(500);
  await composer.locator("textarea").fill("Also cover the rename case");
  await page.locator(`${COMPOSER} button[title*="${TURN_KEYS[locale].at(-1)}"]`).waitFor();
  await fullAccess(page, mode);
  await toolbarChecks(page, locale, "turn");
  await actionChecks(page, locale);
  await pickerChecks(page, locale, "effort (turn)", effort);
  await pickerChecks(page, locale, "mode (turn)", mode);
  await usageChecks(page, locale);
  await conversationChecks(page, locale);
  await workspaceChecks(page, locale);
  await attachmentChecks(page, locale);
  await quickOpenChecks(page, locale);
  if (locale === locales[0]) await paletteChecks(page, locale);
  await reviewChecks(page, locale);
  await sidebarChecks(page, locale);
  await stashChecks(page, locale);
  await phoneChecks(locale);
  if (locale === locales[0]) await commitChecks(page);
  await context.close();
  const fresh = await open(locale);
  await deliveryChecks(fresh.page, locale);
  await fresh.context.close();
}

{
  const { context, page } = await open(locales[0]);
  await clipboardChecks(page);
  await terminalChecks(page);
  await context.close();
  await renderingChecks(locales[0]);
  const interrupted = await open(locales[0]);
  await interruptionChecks(interrupted.page, { check, open, capture, locale: locales[0], url, runningThread: RUNNING_THREAD });
  await interrupted.context.close();
}

// An offered reply is never a send action, including at phone width.
if (locales.includes("en")) {
  const { context, page } = await open("en");
  await page.getByRole("navigation").getByRole("button", { name: /^WebSocket reconnect/ }).first().click();
  const box = page.locator("[data-composer]");
  const offer = page.getByRole("button", { name: /^Insert suggestion/ });
  const draft = "Add a test for reconnecting after a restart";
  for (const action of ["Tab", "typing", "tap"]) {
    await box.fill("Check the reconnect logic after sleep");
    await box.press("Enter");
    await offer.waitFor();
    check((await box.inputValue()) === "", "An offer filled the draft automatically");
    if (action === "tap") {
      await page.setViewportSize({ width: 390, height: 844 });
      await offer.click();
    } else if (action === "Tab") await box.press("Tab");
    else await box.fill("My own reply");
    await offer.waitFor({ state: "hidden" });
    check((await box.inputValue()) === (action === "typing" ? "My own reply" : draft), "Unexpected draft after " + action);
  }
  await context.close();
}

// Last: it gives the demo project a remote.
await overviewChecks(open, check);

await browser.close();
console.log(`${passed} checks passed, ${failures.length} failed.`);
for (const f of failures) console.log(`  failed: ${f}`);
process.exit(failures.length ? 1 : 0);
