#!/usr/bin/env node
/**
 * UI screenshots (Vite dev server and demo daemon already running, data from `seed:demo`).
 *   node scripts/screenshots.mjs [output-dir]
 * Env: YUME_UI_URL (default http://localhost:1420), CHROMIUM_PATH (default /usr/bin/chromium).
 * For neutral captures: start the daemon with YUME_HOSTNAME=yume-local and a demo HOME
 * (project in ~/projects/yume), see docs/ARCHITECTURE.md.
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const out = resolve(process.argv[2] ?? "docs/screenshots");
const url = process.env.YUME_UI_URL ?? "http://localhost:1420";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox"] });

/** `seen`: last version this browser ran; older than the app shows the "What's new" popup. */
async function open(theme = "day", seen = "999.0.0") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "en-US" });
  await context.addInitScript(
    ([t, v]) => {
      localStorage.setItem("yume.theme", JSON.stringify(t));
      localStorage.setItem("yume.panels", JSON.stringify({ git: false, terminal: false }));
      if (!localStorage.getItem("yume.seenVersion")) localStorage.setItem("yume.seenVersion", v);
    },
    [theme, seen],
  );
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole("navigation", { name: "Projects and threads" }).waitFor();
  return page;
}

async function shot(page, name, opts = {}) {
  await page.waitForTimeout(opts.settle ?? 500);
  await page.screenshot({ path: `${out}/${name}.png`, animations: opts.animations ?? "allow" });
  console.log(`${out}/${name}.png`);
}

const thread = (page, title) => page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${title}`) }).first().click();
const toolbar = (page, label) => page.getByRole("button", { name: label, exact: true }).click();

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

// 2. Thread isolated in its worktree + Git panel with diff
{
  const page = await open();
  await thread(page, "xterm.js terminal panel");
  await toolbar(page, "Git changes");
  await page.getByRole("list", { name: "Changed files" }).getByRole("button", { name: /format\.ts/ }).click();
  await page.locator("table").last().waitFor();
  await shot(page, "02-thread-git", { settle: 900 });

  // 3. Built-in terminal in the worktree
  await toolbar(page, "Git changes");
  await toolbar(page, "Terminal");
  await page.locator(".xterm").waitFor();
  await page.waitForTimeout(900);
  await page.keyboard.type("git status --short\r");
  await page.waitForTimeout(500);
  await page.keyboard.type("git log --oneline --no-decorate -3\r");
  await shot(page, "03-terminal", { settle: 1200 });
  await page.context().close();
}

// 4. MCP screen (servers, tools, Yume as a server)
{
  const page = await open();
  await thread(page, "Design system night mode");
  await page.getByRole("button", { name: "MCP servers" }).click();
  await page.getByRole("dialog", { name: "MCP servers" }).waitFor();
  await page.getByRole("button", { name: "Show tools" }).first().click();
  await page.getByText("list_notes").waitFor();
  await shot(page, "04-mcp");
  await page.context().close();
}

// 5. Five agent picker
{
  const page = await open();
  await thread(page, "WebSocket reconnect");
  await page.locator("main button[aria-haspopup=dialog]").first().click();
  await page.getByRole("option", { name: /Claude Code/ }).hover();
  await page.getByRole("option", { name: /Opus/ }).waitFor();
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
  await page.waitForSelector(".yume-caret-last", { timeout: 15_000, polling: "raf" });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${out}/07-streaming.png`, animations: "disabled" });
  console.log(`${out}/07-streaming.png`);
  await page.locator(".yume-caret-last").waitFor({ state: "detached", timeout: 30_000 });
  await page.context().close();
}

// 8. Dusk theme
{
  const page = await open("dusk");
  await thread(page, "xterm.js terminal panel");
  await toolbar(page, "Git changes");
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
  await toolbar(page, "Git changes");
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
    await box.press("Enter");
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
  await page.getByRole("button", { name: "MCP servers" }).click();
  await page.getByRole("dialog", { name: "MCP servers" }).waitFor();
  await page.getByRole("tab", { name: "Tailscale" }).click();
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
  await page.getByRole("navigation").getByRole("button", { name: "No project" }).click();
  await page.getByText("Rename vacation photos").waitFor();
  await page.getByRole("button", { name: "Where" }).click();
  await page.getByRole("listbox", { name: "Where" }).waitFor();
  await shot(page, "19-no-project");
  await page.context().close();
}

// 20. Exact model names with versions
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.locator("main button[aria-haspopup=dialog]").nth(1).click();
  await page.getByRole("option", { name: /Claude Code/ }).hover();
  await page.getByRole("option", { name: /Opus/ }).waitFor();
  await shot(page, "20-models");
  await page.context().close();
}

// 21. Subscription usage
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.getByRole("button", { name: "Usage", exact: true }).click();
  await page.getByRole("dialog", { name: "Usage" }).getByText("Codex").waitFor();
  await shot(page, "21-usage", { settle: 800 });
  await page.context().close();
}

// 22. What's new after an update
{
  // The popup shows as soon as the data is loaded: nothing to click first.
  const page = await open("day", "0.2.0");
  await page.getByRole("dialog", { name: "What's new" }).waitFor();
  await shot(page, "22-whats-new");
  await page.context().close();
}

// 23. Daemon pill: the connection, shown in place
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.getByRole("button", { name: "yume-local" }).click();
  await page.getByRole("dialog", { name: "Connection" }).waitFor();
  await shot(page, "23-daemon-status");
  await page.context().close();
}

// 24. Manage agents: Settings opens on the Agents section
{
  const page = await open();
  await page.keyboard.press("Control+n");
  await page.getByText("What are we building?").waitFor();
  await page.locator("main button[aria-haspopup=dialog]").nth(1).click();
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
  await page.locator("main button[aria-haspopup=dialog]").nth(1).click();
  await page.getByRole("option", { name: /Claude Code/ }).hover();
  await page.getByRole("option", { name: /Opus/ }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("Find why the reconnect test is flaky");
  const effort = page.locator("main button[title^='Reasoning effort']");
  await effort.click();
  await page.getByRole("option", { name: "Extra high" }).click();
  await effort.click();
  await page.getByRole("listbox", { name: "Effort" }).waitFor();
  await shot(page, "26-effort");
  await page.context().close();
}

// 9. Connect screen (daemon not found)
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "en-US" });
  const page = await context.newPage();
  await page.route("**/__yume/daemon.json", (r) => r.fulfill({ status: 404, body: "{}" }));
  await page.goto(url);
  await page.getByText("Daemon offline").waitFor();
  await shot(page, "09-connect");
  await context.close();
}

await browser.close();
