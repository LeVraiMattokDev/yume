import { launch, open, Take, thread } from "./lib3.mjs";
const K = +(process.argv[2] ?? 9), b = await launch(), v = await open(b, { width: 1040, height: 650, dpr: 2 }), { page } = v;
await page.getByRole("button", { name: "Settings", exact: true }).click(); await page.getByRole("tab", { name: "Connection" }).click(); await page.getByRole("button", { name: "Open", exact: true }).first().click();
await page.getByRole("dialog", { name: "MCP servers" }).waitFor(); await page.mouse.move(700, 500); await page.waitForTimeout(800);
const T = new Take("f", v, K, 25.7); T.at = { x: 700, y: 500 }; await T.start();
await T.clickAt(27.37, page.getByRole("button", { name: "Show tools" }).last(), .72, undefined, -.36); T.mark("tools"); await page.getByText("save_page").waitFor(); T.mark("open");
await T.upTo(29.2); await T.stop(); await page.screenshot({ path: "v3/e_f.jpg", type: "jpeg" }); await b.close();
