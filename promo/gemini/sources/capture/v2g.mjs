import { launch, open, thread, Take, daemon, setSlow } from "./lib2.mjs";
const K = +(process.argv[2] ?? 12), [b, b2] = await Promise.all([launch(2), launch(3)]), [v, w] = await Promise.all([open(b, { width: 1000, height: 625, dpr: 2 }), open(b2, { width: 390, height: 844, dpr: 2.5, phone: true })]), d = await daemon();
// The request of the sub-agent take is answered first, so a single one waits.
for (const t of await d.call("threads.list")) if (t.title === "Night tokens") { await thread(v.page, "Night mode for the app").click(); const ok = v.page.getByRole("button", { name: "Allow once" }); if (await ok.waitFor({ timeout: 4000 }).then(() => true, () => false)) { await v.page.waitForTimeout(1200); await ok.click(); await ok.waitFor({ state: "detached" }); await v.page.waitForTimeout(2500); } }
for (const t of await d.call("threads.list")) if (t.title === "Refresh after each edit") await d.call("threads.delete", { threadId: t.id });
const p = (await d.call("projects.list")).find((x) => x.name === "yume");
const t = await d.call("threads.create", { projectId: p.id, providerId: "mock", model: "moon", mode: "approval-required", title: "Refresh after each edit" });
await d.call("threads.subscribe", { threadId: t.id }); await d.call("threads.send", { threadId: t.id, text: "Emit git.changed after every file edit" });
await thread(v.page, "Refresh after each edit").click(); await v.page.getByRole("alertdialog").waitFor();
const list = w.page.getByRole("navigation", { name: "Threads" }); await list.getByRole("button", { name: /^Refresh after each edit/ }).first().waitFor(); await v.page.mouse.move(640, 480); await w.page.waitForTimeout(700);
setSlow(K); const D = new Take("gd", v, K, 28.0), P = new Take("gp", w, K, 28.0), t0 = performance.now(); await Promise.all([D.start(t0), P.start(t0)]);
const tap = async (at, l, fx = .5) => { const r = await l.boundingBox(); await P.upTo(at); const x = r.x + r.width * fx, y = r.y + r.height / 2; P.events.push({ type: "tap", t: P.t(), x, y }); await w.page.touchscreen.tap(x, y); };
await tap(29.66, list.getByRole("button", { name: /^Refresh after each edit/ }).first(), .45);
const allow = w.page.locator("main").getByRole("button", { name: "Allow", exact: true }).first(); await allow.waitFor(); await P.wait(.5);
await tap(31.44, allow); P.mark("allowed"); D.mark("allowed");
await P.upTo(34); await Promise.all([D.stop(), P.stop()]); setSlow(1);
await v.page.screenshot({ path: "v2/e_g.jpg", type: "jpeg" }); await w.page.screenshot({ path: "v2/e_p.jpg", type: "jpeg" }); await b.close(); await b2.close(); d.close();
