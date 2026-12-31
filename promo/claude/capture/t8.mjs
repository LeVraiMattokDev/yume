import { launch, open, thread, Take, daemon, setSlow } from "./lib.mjs";
const K = +(process.argv[2] ?? 14);
const b = await launch(2), b2 = await launch(3); const v = await open(b); const w = await open(b2, { width: 390, height: 844, dpr: 3, phone: true }); const d = await daemon();
const p = (await d.call("projects.list")).find((x) => x.name === "yume");
// On a fresh demo: the comparison and the sub-agents of the earlier takes, without filming them.
{ const all = await d.call("threads.list"); const root = all.find((t) => t.title === "Night mode for the app");
  if (!all.some((t) => t.title === "Night tokens")) {
    const site = (await d.call("projects.list")).find((x) => x.name === "portfolio");
    await d.call("compare.start", { projectId: site.id, title: "Dark mode toggle", text: "Add a dark mode toggle", mode: "auto-accept-edits", contenders: ["moon", "star", "cloud"].map((model) => ({ providerId: "mock", model, effort: null })) });
    for (const [title, model, text, mode] of [["Dusk contrast", "cloud", "Check the dusk theme contrast", "auto-accept-edits"], ["Icon strokes", "star", "Audit the icon stroke widths", "auto-accept-edits"], ["Night tokens", "moon", "Write the night color tokens", "approval-required"]]) { const t = await d.call("threads.create", { projectId: root.projectId, providerId: "mock", model, mode, parentThreadId: root.id, title }); await d.call("threads.send", { threadId: t.id, text }); }
    await new Promise((r) => setTimeout(r, 4000)); } }
// The night tokens of the sub-agent take are approved first, so one request waits.
for (const t of await d.call("threads.list")) if (t.title === "Night tokens") { await thread(v.page, "Night mode for the app").click(); const ok = v.page.getByRole("button", { name: "Allow once" }); await ok.waitFor(); await v.page.waitForTimeout(1200); await ok.click(); await ok.waitFor({ state: "detached" }); await v.page.waitForTimeout(2500); }
for (const t of await d.call("threads.list")) if (t.title === "Refresh after each edit") await d.call("threads.delete", { threadId: t.id });
const t = await d.call("threads.create", { projectId: p.id, providerId: "mock", model: "moon", mode: "approval-required", title: "Refresh after each edit" });
await d.call("threads.subscribe", { threadId: t.id });
await d.call("threads.send", { threadId: t.id, text: "Emit git.changed after every file edit" });
await thread(v.page, "Refresh after each edit").click(); await v.page.getByRole("alertdialog").waitFor();
const list = w.page.getByRole("navigation", { name: "Threads" }); await list.getByRole("button", { name: /^Refresh after each edit/ }).first().waitFor();
await v.page.mouse.move(960, 640); await w.page.waitForTimeout(700);
setSlow(K);
const D = new Take("t8d", v, K), P = new Take("t8p", w, K); const t0 = performance.now(); await Promise.all([D.start(t0), P.start(t0)]);
await P.until(.35); const row = await list.getByRole("button", { name: /^Refresh after each edit/ }).first().boundingBox();
P.events.push({ type: "tap", t: P.t(), x: row.x + row.width * .4, y: row.y + row.height / 2 }); await w.page.touchscreen.tap(row.x + row.width * .4, row.y + row.height / 2);
const allow = w.page.locator("main").getByRole("button", { name: "Allow", exact: true }).first(); await allow.waitFor(); await P.wait(1.35);
const a = await allow.boundingBox(); P.events.push({ type: "tap", t: P.t(), x: a.x + a.width / 2, y: a.y + a.height / 2 }); await w.page.touchscreen.tap(a.x + a.width / 2, a.y + a.height / 2); P.mark("allowed"); D.mark("allowed");
await P.wait(3.2);
await Promise.all([D.stop(), P.stop()]); setSlow(1);
await v.page.screenshot({ path: "l8.jpg", type: "jpeg" }); await w.page.screenshot({ path: "l9.jpg", type: "jpeg" }); await b.close(); await b2.close(); d.close();
