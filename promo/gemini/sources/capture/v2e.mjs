import { launch, open, Take, thread } from "./lib2.mjs";
const K = +(process.argv[2] ?? 9), b = await launch(), v = await open(b, { width: 1200, height: 750, dpr: 2 }), { page } = v;
await thread(page, "Reconnect after sleep").click(); await page.waitForTimeout(600); await page.mouse.move(420, 560); await page.waitForTimeout(300);
const T = new Take("e", v, K, 23.9); T.at = { x: 420, y: 560 }; await T.start();
await T.clickAt(24.58, page.getByRole("button", { name: "Usage", exact: true }), .5); T.mark("usage"); const u = page.getByRole("dialog", { name: "Usage" }); await u.waitFor();
await T.upTo(25.1); await T.move({ x: 820, y: 330 }, .7); await T.upTo(27.2); await T.stop(); await page.screenshot({ path: "v2/e_e.jpg", type: "jpeg" }); await b.close();
