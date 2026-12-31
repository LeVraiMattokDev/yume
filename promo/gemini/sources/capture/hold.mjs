// Keeps the demo running: captures connect to it.
import { writeFileSync } from "node:fs";
writeFileSync(process.env.PROMO_READY, JSON.stringify({ url: process.env.YUME_UI_URL, data: process.env.YUME_DATA_DIR, slow: process.env.YUME_SLOW_FILE, portfolio: process.env.YUME_DEMO_PROJECT_2 }));
await new Promise(() => setInterval(() => {}, 1e6));
