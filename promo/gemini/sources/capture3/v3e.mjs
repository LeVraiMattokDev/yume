import { launch, open, Take, thread } from "./lib3.mjs";
const K = +(process.argv[2] ?? 9), b = await launch(), v = await open(b, { width: 1200, height: 750, dpr: 2 }), { page } = v;
await thread(page, "Reconnect after sleep").click(); await page.waitForTimeout(600); await page.mouse.move(330, 560); await page.waitForTimeout(300);
const T = new Take("e", v, K, 23.4); T.at = { x: 330, y: 560 }; await T.start();
await T.clickAt(24.83, page.getByRole("button", { name: "Usage", exact: true }), .52, undefined, -.32); T.mark("usage"); const u = page.getByRole("dialog", { name: "Usage" }); await u.waitFor();
await T.upTo(25.05); await T.move({ x: 820, y: 330 }, .8, undefined, .28); await T.upTo(26.9); await T.stop(); await page.screenshot({ path: "v3/e_e.jpg", type: "jpeg" }); await b.close();
