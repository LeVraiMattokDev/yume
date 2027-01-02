#!/usr/bin/env node
/**
 * UI screenshots of the demo that `scripts/with-demo.mjs` starts.
 *   pnpm screenshots [output-dir]
 * Env: YUME_UI_URL (default http://localhost:1420), CHROMIUM_PATH (default /usr/bin/chromium).
 * The built-in browser and the Bakus open small demo sites this script serves on 127.0.0.1:5173
 * (`demo-site.mjs`; YUME_DEMO_SITE_PORT, set for the daemon too, changes the port). The Bakus need
 * Chrome or Edge on the daemon's machine.
 */
import { mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { waitForChatLayout } from "./chat-layout.mjs";
import { BRANCH_THREAD, openBranchThread } from "./demo-branch.mjs";
import { serveDemoSite } from "./demo-site.mjs";

const out = resolve(process.argv[2] ?? "docs/screenshots");
const url = process.env.YUME_UI_URL ?? "http://localhost:1420";
mkdirSync(out, { recursive: true });

const sitePort = Number(process.env.YUME_DEMO_SITE_PORT ?? 5173);
const site = await serveDemoSite(sitePort);

// The density is also set for the whole browser: sandboxed frames run in processes that ignore the one of the page.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox", "--force-device-scale-factor=2"] });

// Playwright only takes PNG, about 2 MB each at this density: this blank page turns them into WebP.
const encoder = await browser.newPage();

async function save(name, png) {
  const webp = await encoder.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.9).split(",")[1];
  }, png.toString("base64"));
  writeFileSync(`${out}/${name}.webp`, Buffer.from(webp, "base64"));
  console.log(`${out}/${name}.webp`);
}

/** `seen`: last version this browser ran; older than the app shows the "What's new" popup. */
async function open(theme = "day", seen = "999.0.0", phone = false) {
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const context = await browser.newContext({ viewport, hasTouch: phone, isMobile: phone, deviceScaleFactor: 2, locale: "en-US" });
  await context.addInitScript(
    ([t, v]) => {
      if (window !== top) return;
      localStorage.setItem("yume.theme", JSON.stringify(t));
      localStorage.setItem("yume.panels", JSON.stringify({ tools: false, terminal: false }));
      if (!localStorage.getItem("yume.seenVersion")) localStorage.setItem("yume.seenVersion", v);
    },
    [theme, seen],
  );
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole("navigation", { name: "Threads" }).waitFor();
  await skyPainted(page);
  if (phone) return page;
  // From home, where the request of the thread it opened on shows in the corner as well.
  await page.keyboard.press("Control+n");
  await page.getByRole("region", { name: "Requests waiting for your answer" }).waitFor();
  await fold(page);
  return page;
}

/** The requests of the demo threads would cover a corner of every picture: folded to a line. */
async function fold(page) {
  const later = page.getByRole("button", { name: "Later", exact: true });
  // They come one after the other.
  for (let quiet = 0; quiet < 4; quiet++) {
    await page.waitForTimeout(150);
    if (!(await later.count())) continue;
    await later.first().click();
    quiet = -1;
  }
}

/** The theme's painting is decoded and has finished fading in over its color. */
async function skyPainted(page) {
  await page.waitForFunction(() => {
    const sky = document.querySelector(".yume-sky-in");
    return sky !== null && sky.getAnimations().every((a) => a.playState === "finished");
  });
}

async function shot(page, name, opts = {}) {
  await page.waitForTimeout(opts.settle ?? 500);
  if (opts.chatBackground) await waitForChatLayout(page, opts.chatBackground);
  await save(name, await page.screenshot({ animations: opts.animations ?? "allow" }));
}

/** The picture to share, once it is drawn. */
async function shareCard(page, name) {
  await page.getByRole("button", { name: "Share card", exact: true }).click();
  await page.getByRole("dialog", { name: "Share card" }).waitFor();
  await shot(page, name, { settle: 1500 });
}

const thread = (page, title) => page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${title}`) }).first().click();

// 42. Moon phase and the nights to come
{
  const page = await open("dusk");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByRole("switch", { name: "Moon phase widget" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Moon:/ }).click();
  await page.getByRole("dialog", { name: "Moon" }).waitFor();
  await page.mouse.move(0, 0);
  await shot(page, "42-moon");
  await page.context().close();
}

// The same open thread before and after switching to the painted sky.
for (const theme of ["day", "dusk"]) {
  const page = await open(theme);
  await thread(page, "xterm.js terminal panel");
  await page.locator(".chat-messages [data-message]").first().waitFor();
  await shot(page, `74-chat-solid-${theme}`, { chatBackground: "solid" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Theme sky" }).click();
  if (theme === "day") await shot(page, "75-appearance", { chatBackground: "sky" });
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);
  await shot(page, `76-chat-sky-${theme}`, { chatBackground: "sky" });
  await page.context().close();
}

// 1. New thread home (project / worktree choice)
{
  const page = await open();
  await thread(page, "Design system night mode");
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.getByRole("radio", { name: "Worktree" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("Add a search panel to threads");
  await shot(page, "01-home");
  await page.context().close();
}

// 2. Thread isolated in its worktree + Git changes with diff, in the tools panel
{
  const page = await open();
  await thread(page, "xterm.js terminal panel");
  await page.keyboard.press("Control+Shift+G");
  await page.getByRole("listbox", { name: "Changed files" }).getByRole("option", { name: /terminal-theme\.ts/ }).click();
  await page.locator("table").last().waitFor();
  await shot(page, "02-thread-git", { settle: 900 });

  // 3. Two built-in terminals in the worktree
  await page.keyboard.press("Control+Shift+G");
  await page.keyboard.press("Control+Backquote");
  const shell = async (slot) => {
    await page.locator(`[data-terminal-slot="${slot}"][aria-selected="true"]:enabled`).waitFor();
    await page.locator("[data-terminal-add]:enabled").waitFor();
    await page.locator(".xterm-helper-textarea").focus();
  };
  await shell(1);
  await page.locator("[data-terminal-add]").click();
  await shell(2);
  await page.keyboard.type("git status --short\r");
  await page.waitForTimeout(500);
  await page.keyboard.type("git log --oneline --no-decorate -3\r");
  await shot(page, "03-terminal", { settle: 1200 });
  // Windows does not let the folder of a running shell move, which picture 52 needs.
  await page.keyboard.type("exit\r");
  await page.locator('[data-terminal-slot="1"]').click();
  await shell(1);
  await page.keyboard.type("exit\r");
  await page.waitForTimeout(500);
  await page.context().close();
}

// The same review at two sizes, then navigation and drafts without sending a message.
{
  const page = await open();
  await thread(page, "xterm.js terminal panel");
  await page.locator("[data-group-projects]").click();
  await page.locator("main [data-git-branch]").click();
  await page.getByRole("listbox", { name: "Changed files" }).getByRole("option", { name: /terminal-theme\.ts/ }).click();
  await page.locator(".git-review [data-review-code]").filter({ hasText: "export const" }).click();
  await page.keyboard.press("Control+f");
  const find = page.getByRole("search", { name: "Find in patch" }).locator("input");
  await find.fill("export const NIGHT");
  await page.waitForFunction(() => CSS.highlights.has("yume-diff-find-current"));
  await page.mouse.move(0, 0);
  await shot(page, "65-find-code");
  await find.press("Escape");
  await page.locator('.git-review tr[data-kind="add"]').filter({ hasText: "cursor:" }).getByRole("button").click();
  const comment = page.locator("[data-review-note] textarea");
  await comment.fill("Check the cursor contrast against the night background.");
  await shot(page, "62-review-note");
  await comment.press("Control+Enter");
  await page.locator("[data-review-note]").waitFor({ state: "hidden" });
  await page.keyboard.press("Control+b");
  await page.setViewportSize({ width: 900, height: 600 });
  await page.locator("[data-compact-sidebar]").waitFor();
  await shot(page, "61-compact-review", { settle: 850 });
  await page.context().close();
}

{
  const page = await open("dusk");
  await thread(page, "xterm.js terminal panel");
  await page.locator("[data-group-projects]").click();
  const message = page.locator("main [data-composer]");
  await message.fill("Keep the terminal open when I switch threads.");
  await message.press("Control+s");
  await message.fill("Add a keyboard shortcut to restart a shell.");
  await message.press("Control+s");
  await message.fill("Check the cursor contrast at dusk.");
  await page.mouse.move(0, 0);
  await page.keyboard.down("Control");
  await page.locator('[data-thread-number="1"]').waitFor();
  await shot(page, "66-thread-numbers");
  await page.keyboard.up("Control");
  await page.locator("main [data-stash]").click();
  await page.getByRole("option").filter({ hasText: "Keep the terminal open" }).waitFor();
  await shot(page, "64-draft-stash");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+p");
  const search = page.getByRole("dialog").getByRole("combobox");
  await search.fill("terminal:7");
  await page.getByRole("option").filter({ hasText: "terminal-theme.ts:7" }).first().waitFor();
  await shot(page, "63-quick-open");
  await page.context().close();
}

// The web interface at phone width. Use the actual touch layout and its own Back control.
{
  const page = await open("day", "999.0.0", true);
  const threads = page.getByRole("navigation", { name: "Threads" });
  const conversation = (title) => threads.getByRole("button", { name: title }).first();
  await conversation(/^Emit git\.changed/).waitFor();
  await page.locator("[data-group-projects]").tap();
  await shot(page, "43-phone-threads");
  await conversation(/^xterm\.js terminal panel/).tap();
  await page.locator("main [data-message]").first().waitFor();
  await shot(page, "44-phone-thread");
  await page.getByRole("button", { name: "Back", exact: true }).first().tap();
  await conversation(/^Emit git\.changed/).tap();
  await page.locator("main [data-approval-pending]").first().waitFor();
  await shot(page, "45-phone-approval");
  await page.context().close();
}

// 4. MCP screen (servers, tools, Yume as a server)
{
  const page = await open();
  await thread(page, "Design system night mode");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Connection" }).click();
  await page.getByRole("button", { name: "Open", exact: true }).first().click();
  await page.getByRole("dialog", { name: "MCP servers" }).waitFor();
  // The first server is switched off: its tools cannot be shown.
  await page.getByRole("button", { name: "Show tools" }).last().click();
  await page.getByText("list_notes").waitFor();
  await shot(page, "04-mcp");
  await page.context().close();
}

// 5. Agent picker
{
  const page = await open();
  await thread(page, "WebSocket reconnect");
  await page.locator("main button[aria-haspopup=dialog]").nth(1).click();
  await page.getByRole("option", { name: /Claude Code/ }).hover();
  await page.getByRole("option", { name: /Opus/ }).first().waitFor();
  await shot(page, "05-agent-picker");
  await page.context().close();
}

// 6. Ask mode: the card waits for the user
{
  const page = await open();
  await thread(page, "Emit git.changed");
  await page.getByRole("alertdialog").waitFor();
  await shot(page, "06-approval");
  await page.context().close();
}

// 7. Live streaming with activity blocks
{
  const page = await open();
  await thread(page, "Design system night mode");
  await page.getByRole("textbox", { name: "Message" }).fill("What if the daemon restarts mid-turn?");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".yume-caret", { timeout: 15_000, polling: "raf" });
  const reply = page.locator('[class~="group/msg"]').last();
  await reply.getByText(/working for .*about .* TPS$/).waitFor();
  if (await page.locator("header").getByText(/TPS/).count()) throw new Error("Unexpected header rate");
  await save("07-streaming", await page.screenshot({ animations: "disabled" }));
  await page.locator(".yume-caret").waitFor({ state: "detached", timeout: 30_000 });
  await reply.getByText(/worked for .* TPS excluding tools and approvals/).waitFor();
  await page.context().close();
}

// 8. Dusk theme
{
  const page = await open("dusk");
  await thread(page, "xterm.js terminal panel");
  await page.keyboard.press("Control+Shift+G");
  await page.locator("table").last().waitFor();
  await shot(page, "08-dusk", { settle: 900 });
  await page.context().close();
}

// 11. Sunrise sky: home, the logo keeps its blue disc
{
  const page = await open("sunrise");
  await thread(page, "Design system night mode");
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await shot(page, "11-sunrise");
  await page.context().close();
}

// 13. Sunset sky: approval card
{
  const page = await open("sunset");
  await thread(page, "Emit git.changed");
  await page.getByRole("alertdialog").waitFor();
  await shot(page, "13-sunset");
  await page.context().close();
}

// 14. Mist sky: thread and Git panel
{
  const page = await open("mist");
  await thread(page, "xterm.js terminal panel");
  await page.keyboard.press("Control+Shift+G");
  await page.locator("table").last().waitFor();
  await shot(page, "14-mist", { settle: 900 });
  await page.context().close();
}

// 15. Queue: messages written while the turn waits for approval
{
  const page = await open();
  await thread(page, "Emit git.changed");
  await page.getByRole("alertdialog").waitFor();
  const box = page.getByRole("textbox", { name: "Message" });
  for (const text of ["Also add a reconnect test", "Then update the README"]) {
    await box.fill(text);
    await box.press("Control+Enter");
    await page.getByText(text).last().waitFor();
  }
  await box.fill("And note it in the changelog");
  await shot(page, "15-queue");
  // Empty the queue to leave the demo intact.
  const remove = page.getByRole("button", { name: /from queue$/ });
  while (await remove.count()) {
    await remove.first().click();
    await page.waitForTimeout(150);
  }
  await page.context().close();
}

// 16. MCP screen: remote access and exposed tools
{
  const page = await open();
  await thread(page, "Design system night mode");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Connection" }).click();
  await page.getByRole("button", { name: "Open", exact: true }).first().click();
  await page.getByRole("dialog", { name: "MCP servers" }).waitFor();
  await page.getByRole("button", { name: "Remote access" }).click();
  await page.getByRole("radio", { name: "Tailscale" }).click();
  await page.getByRole("region", { name: "Remote access" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(page, "16-mcp-remote");
  await page.context().close();
}

// 17. Settings
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  await shot(page, "17-settings");

  // 18. Language: the whole interface switches at once
  await page.getByRole("radio", { name: "Français" }).click();
  await page.getByRole("dialog", { name: "Réglages" }).waitFor();
  await shot(page, "18-language");
  await page.getByRole("radio", { name: "English" }).click();
  await page.context().close();
}

// 19. No project: a new thread runs in the home folder
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByRole("button", { name: /^Project: / }).click();
  await page.getByRole("option", { name: /^Chats/ }).click();
  await page.getByRole("button", { name: "Project: Chats" }).click();
  await page.getByRole("listbox", { name: "Project" }).waitFor();
  await shot(page, "19-no-project");
  await page.context().close();
}

// 20. Exact model names with versions
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.locator("div:has(> [data-composer]) button[aria-haspopup=dialog]").nth(1).click();
  await page.getByRole("option", { name: /Claude Code/ }).hover();
  await page.getByRole("option", { name: /Opus/ }).first().waitFor();
  await shot(page, "20-models");
  await page.getByRole("searchbox").fill("opus");
  await shot(page, "54-model-search");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: /Skills/ }).click();
  await page.locator('textarea[aria-label="SKILL.md"]').fill("---\nname: review\ndescription: Review a change before opening a pull request\n---\nRead the diff. Check error paths and summarize missing tests.");
  await shot(page, "55-skills");
  await page.context().close();
}

// 21. Subscription usage
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.getByRole("button", { name: "Usage", exact: true }).click();
  const usage = page.getByRole("dialog", { name: "Usage" });
  await usage.getByRole("slider", { name: "Cost per day" }).waitFor();

  // 27. The usage of one model, opened from the monthly Cost view
  await usage.locator("tbody button").first().click();
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 2);
  await page.mouse.move(5, 5);
  await shot(page, "27-usage-models", { settle: 800 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 1);

  // 54. The usage as a picture to share
  await shareCard(page, "54-share-usage");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Share card" }).waitFor({ state: "detached" });

  await usage.getByRole("radio", { name: "Limits" }).click();
  await usage.getByRole("heading", { name: "Codex", exact: true }).waitFor();
  await shot(page, "21-usage", { settle: 800 });
  await page.context().close();
}

// 28. Tools panel: the project's files and a colored preview
{
  const page = await open();
  await thread(page, "xterm.js terminal panel");
  await page.keyboard.press("Control+Shift+E");
  const tree = page.getByRole("tree");
  for (const folder of ["apps", "desktop", "src", "lib"]) await tree.getByRole("treeitem", { name: new RegExp(`^${folder}\\b`) }).first().click();
  await tree.getByRole("treeitem", { name: /^format\.ts/ }).click();
  await page.locator(".yume-code .hljs-keyword").first().waitFor();
  await shot(page, "28-files", { settle: 700 });
  await page.context().close();
}

// 29. Tools panel: the built-in browser on a local dev server
{
  const page = await open();
  await thread(page, "xterm.js terminal panel");
  await page.keyboard.press("Control+Shift+B");
  const address = page.getByRole("textbox", { name: "Address" });
  await address.fill(`localhost:${sitePort}`);
  await address.press("Enter");
  await page.frameLocator("iframe").getByText("Small tools, made with care").waitFor();
  await page.locator("main").click({ position: { x: 20, y: 20 } });
  await shot(page, "29-browser", { settle: 600 });

  // 30. A page that refuses frames: said plainly, with a way out
  await address.fill(`localhost:${sitePort}/account`);
  await address.press("Enter");
  await page.getByText("This site can't be shown here").waitFor();
  await page.locator("main").click({ position: { x: 20, y: 20 } });
  await shot(page, "30-browser-blocked", { settle: 400 });
  await page.context().close();
}

// 31. Type: a conversation, read at full size
{
  const page = await open();
  await thread(page, "Design system night mode");
  await shot(page, "31-typography", { settle: 700 });
  await page.context().close();
}

// 22. What's new after an update
{
  // The popup shows as soon as the data is loaded: nothing to click first.
  const page = await open("day", "0.2.2");
  await page.getByRole("dialog", { name: "What's new" }).waitFor();
  await shot(page, "22-whats-new");
  await page.context().close();
}

// 23. Daemon pill: the connection, shown in place
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Connection" }).click();
  await page.getByRole("button", { name: "This computer" }).click();
  await page.getByText("yume-local").waitFor();
  await shot(page, "23-daemon-status");
  await page.context().close();
}

// 24. Manage agents: Settings opens on the Agents section
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.locator("div:has(> [data-composer]) button[aria-haspopup=dialog]").nth(1).click();
  await page.getByText("Manage agents").click();
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  await shot(page, "24-manage-agents", { settle: 700 });
  await page.context().close();
}

// 25. Delete asks in place, no browser dialog
{
  const page = await open();
  await thread(page, "WebSocket reconnect");
  await page.getByRole("button", { name: /^Actions for WebSocket/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("menuitem", { name: "Delete for good" }).waitFor();
  await shot(page, "25-confirm-in-place");
  await page.context().close();
}

// 26. Reasoning effort: only the levels the model accepts
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.locator("div:has(> [data-composer]) button[aria-haspopup=dialog]").nth(1).click();
  await page.getByRole("option", { name: /Claude Code/ }).hover();
  await page.getByRole("option", { name: /Opus/ }).first().click();
  await page.getByRole("textbox", { name: "Message" }).fill("Find why the reconnect test is flaky");
  const effort = page.locator("main button[title^='Reasoning effort']");
  await effort.click();
  await page.getByRole("option", { name: "Extra high" }).click();
  await effort.click();
  await page.getByRole("listbox", { name: "Effort" }).waitFor();
  await shot(page, "26-effort");
  await page.context().close();
}

// Bakus at work on the demo shop
{
  const page = await open();
  const strip = page.locator("aside").getByRole("region", { name: "Bakus" });
  const ask = async (name, text) => {
    await strip.getByRole("button", { name: new RegExp(`^${name}, `) }).click();
    await page.getByRole("textbox", { name: "Message" }).fill(text);
    await page.keyboard.press("Enter");
  };
  await ask("Sora", "What is new in the workshop's journal?");
  await page.getByText("the workshop now").waitFor();
  await ask("Nami", "Where is my order?");
  await page.getByText("wants you to sign in").first().waitFor();

  // 34. A careful Baku asks before it sends
  await ask("Yuzu", "Ask the lantern shop if they ship to France");
  await page.getByRole("button", { name: /^Go ahead/ }).waitFor();
  await fold(page);
  await shot(page, "34-baku-asks", { settle: 1200 });

  // 33. A Baku's room: its conversation and its live screen
  await ask("Momo", "Find me a lantern for the terrace, under 50 €");
  await page.getByText("Shall I look for a second one?").waitFor();
  await fold(page);
  await shot(page, "33-baku-room", { settle: 1200 });

  // 32. All of them at a glance
  await strip.getByRole("button", { name: "Bakus", exact: true }).click();
  await page.getByRole("heading", { name: "Bakus" }).waitFor();
  await shot(page, "32-bakus", { settle: 1500 });

  // 55. The Bakus as a picture to share
  await shareCard(page, "55-share-bakus");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Share card" }).waitFor({ state: "detached" });
  await page.context().close();
}

// Made by agents: an interface in the chat, a designed artifact
{
  const page = await open();
  await thread(page, "What the house would cost");
  await page.locator("main iframe").evaluate((frame) => frame.scrollIntoView({ block: "center" }));
  await fold(page);
  await shot(page, "38-chat-ui", { settle: 1500 });

  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.getByRole("button", { name: "Ask for a design" }).click();
  await page.getByRole("listbox", { name: "Ask for a design" }).waitFor();
  await shot(page, "39-design");
  await page.keyboard.press("Escape");

  await thread(page, "Perseids poster");
  await page.keyboard.press("Control+Shift+P");
  await page.getByRole("button", { name: "Reload" }).waitFor();
  await fold(page);
  await shot(page, "40-artifact", { settle: 4000 });
  await page.context().close();
}

// The archive open at the bottom of the sidebar, and a Baku asked from a thread
{
  const page = await open();
  await page.getByRole("button", { name: /^Archived/ }).click();
  await page.getByText("First sky painting").waitFor();
  await page.keyboard.press("Control+n");
  await page.getByRole("textbox", { name: "Message" }).fill("@Momo find me a paper lantern for the hall");
  await fold(page);
  await shot(page, "41-archive", { settle: 900 });
  await page.context().close();
}

// Compare: the same task given to several agents
{
  const page = await open();
  await page.getByRole("button", { name: /^Project: / }).click();
  await page.getByRole("option", { name: "yume", exact: true }).click();
  await page.getByRole("radio", { name: "Compare" }).click();
  await page.getByRole("button", { name: "Add an agent" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("Show durations the way people say them: 3 min 20 s");
  await shot(page, "35-compare-setup");

  await thread(page, "Readable durations");
  await page.getByRole("button", { name: "Keep this one" }).first().waitFor();
  await shot(page, "36-compare", { settle: 900 });

  // 53. The comparison as a picture to share
  await shareCard(page, "53-share-compare");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Share card" }).waitFor({ state: "detached" });

  await page.getByRole("radio", { name: /^Files/ }).click();
  await page.locator("table").last().waitFor();
  await page.getByRole("button", { name: "Expand review" }).click();
  await shot(page, "37-compare-files", { settle: 900 });
  await page.context().close();
}

// 9. Connect screen (daemon not found)
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "en-US" });
  const page = await context.newPage();
  await page.route("**/__yume/daemon.json", (r) => r.fulfill({ status: 404, body: "{}" }));
  await page.goto(url);
  await page.getByText("Yume service offline").waitFor();
  await skyPainted(page);
  await shot(page, "09-connect");
  await context.close();
}

// 50. A commit that takes only some of the changed files
{
  const page = await open();
  await thread(page, "xterm.js terminal panel");
  await page.keyboard.press("Control+Shift+G");
  await page.locator("[aria-pressed]", { hasText: "Commit" }).click();
  await page.getByRole("textbox", { name: "Commit message" }).fill("feat: night palette for the terminal");
  await page.getByRole("listbox", { name: "Changed files" }).locator("input[type=checkbox]").last().uncheck();
  await page.locator("table").last().waitFor();
  await page.getByRole("button", { name: "Expand review" }).click();
  await shot(page, "50-commit-files", { settle: 900 });
  await page.context().close();
}

// 51. What a project gives its new worktrees
{
  const page = await open();
  await page.getByRole("button", { name: /^Project: / }).click();
  await page.getByRole("option", { name: "yume", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Worktree setup" }).click();
  const setup = page.getByRole("dialog", { name: "Set up yume" });
  await setup.getByRole("textbox", { name: "Files to copy" }).fill(".env*\napps/*/.env");
  await setup.getByRole("textbox", { name: "Install command" }).fill("pnpm install");
  await setup.getByRole("textbox", { name: "Run command" }).fill("pnpm dev");
  await shot(page, "51-worktree-setup");
  await page.context().close();
}

// 52. A deleted thread whose folder something else took: Yume leaves it and says where. Last, since the thread goes.
{
  const worktrees = join(process.env.YUME_DATA_DIR, "worktrees/yume");
  const folder = join(worktrees, readdirSync(worktrees).find((name) => name.startsWith("xterm")));
  const page = await open();
  renameSync(folder, `${folder}-moved`);
  mkdirSync(folder);
  writeFileSync(join(folder, "notes.md"), "Not from this thread\n");
  await page.getByRole("button", { name: /^Actions for xterm/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  // A click right after the first one does not count.
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Delete for good" }).click();
  await page.getByRole("alert").filter({ hasText: "left this on the disk" }).waitFor();
  await shot(page, "52-left-on-disk", { settle: 900 });
  await page.context().close();
}

// 56. A single invitation after three accepted submissions.
{
  const page = await open();
  await thread(page, "Design system night mode");
  const message = page.getByRole("textbox", { name: "Message" });
  for (const text of ["Review the theme tokens", "Check keyboard focus", "Summarize the changes"]) {
    await message.fill(text);
    await page.keyboard.press("Enter");
    await page.waitForFunction((field) => field.value === "", await message.elementHandle());
  }
  await page.getByRole("complementary", { name: "Enjoying Yume?" }).waitFor();
  await shot(page, "56-github-star");
  await page.context().close();
}

// 64. The note a thread's agent is told about the other providers, from its permissions menu
{
  const page = await open();
  await thread(page, "WebSocket reconnect");
  await page.getByTitle(/^Permissions:/).click();
  await page.getByRole("button", { name: "What the agent is told" }).click();
  await page.getByRole("dialog", { name: "What the agent is told" }).getByText("<yume_note>").waitFor();
  await shot(page, "64-agent-note");
  await page.context().close();
}

// 57-58. A suggested follow-up is only a draft, on desktop and phone.
{
  const page = await open();
  await thread(page, "WebSocket reconnect");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Check the reconnect logic after sleep");
  await box.press("Enter");
  const offer = page.getByRole("button", { name: /^Insert suggestion/ });
  await offer.waitFor();
  await shot(page, "57-suggest-reply");
  await page.setViewportSize({ width: 390, height: 844 });
  await offer.waitFor();
  await shot(page, "58-suggest-reply-phone");
  await offer.click();
  if ((await box.inputValue()) !== "Add a test for reconnecting after a restart") throw new Error("Suggestion did not fill the draft");
  await page.context().close();
}

// 72-73. Overview of a branch with a pull request, then one of its patches. Last: it gives the demo project a remote.
for (const [name, theme] of [["72-overview", "day"], ["73-overview-diff", "dusk"]]) {
  const page = await open(theme);
  if (theme === "day") await openBranchThread(page);
  else await thread(page, BRANCH_THREAD);
  await page.keyboard.press("Control+Shift+O");
  const overview = page.locator("[data-overview]");
  await overview.getByText("#128").waitFor();
  if (theme === "dusk") {
    for (const id of ["workspace", "pullRequest"]) await overview.locator(`[data-section="${id}"] h3 button`).click();
    await overview.getByRole("button", { name: /reply-duration\.ts/ }).first().click();
    await overview.locator("table").waitFor();
  }
  await page.mouse.move(0, 0);
  await shot(page, name, { settle: 1200 });
  await page.context().close();
}

await browser.close();
site.close();
