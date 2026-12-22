import { connectDemo, parseLine } from "./mock-tools.ts";
import type { TurnContext, YumeMcpAccess } from "./types.ts";

const ADDRESS = /https?:\/\/[^\s)]+/;

/** The shop of `scripts/demo-site.mjs`. */
const SHOP = `http://chochin.localhost:${process.env.YUME_DEMO_SITE_PORT ?? 5173}`;

/** What the Bakus of the demo are asked, and how they go about it. A name after @ stands for the control read with it. */
const TASKS: { request: RegExp; script: string[] }[] = [
  {
    request: /under 50/i,
    script: [
      `open {"url":"${SHOP}/"}`,
      'click {"ref":"@Add Moon paper lantern"}',
      "say Three lanterns are under 50 €:",
      "say - **Moon paper lantern**, 39 €: the one I would take, it is in the cart",
      "say - Red festival lantern, 48 € instead of 62 €",
      "say - Small cherry lantern, 29 €, a bit small for a terrace",
      "say Delivery is free from 60 €. Shall I look for a second one?",
    ],
  },
  {
    request: /journal/i,
    script: [
      `open {"url":"${SHOP}/journal"}`,
      "say Three things this week: the **winter paper** has arrived, two **evenings to learn** how to glue the ribs open on January 14 and 21, and the workshop now **repairs** old lanterns.",
    ],
  },
  {
    request: /ship to/i,
    script: [
      `open {"url":"${SHOP}/contact"}`,
      'type {"ref":"@Email","text":"yuzu@example.com"}',
      'type {"ref":"@Message","text":"Hello, do you ship to France, and how long does it take? Thank you!"}',
      'click {"ref":"@Send message"}',
      "say Sent. They answer within two days.",
    ],
  },
  {
    request: /my order/i,
    script: [
      `open {"url":"${SHOP}/account"}`,
      'hand_over {"reason":"The shop wants you to sign in to show your orders."}',
      "say Your order left Kyoto yesterday. It should arrive on Thursday.",
    ],
  },
];

/**
 * Demo agent of a Baku: goes through Yume's MCP server like a real one, so its browser, its questions
 * to the user and its memory are the real thing. A message made of calls and `say ...` lines is played
 * line by line, a request of the demo too; any other one opens the address it holds.
 */
export async function playBaku(ctx: TurnContext, yume: YumeMcpAccess): Promise<void> {
  const demo = await connectDemo(ctx, yume);
  let page = "";

  const call = async (name: string, args: Record<string, unknown>) => {
    if (typeof args.ref === "string" && args.ref.startsWith("@")) args.ref = refOf(page, args.ref.slice(1)) ?? args.ref;
    const output = await demo.call(name, args);
    // An action only answers with what changed on the page.
    page = name === "open" ? output : `${page}\n${output}`;
    return output;
  };

  try {
    const lines = TASKS.find((t) => t.request.test(ctx.prompt))?.script ?? ctx.prompt.split("\n").map((l) => l.trim());
    const steps = lines.flatMap((l) => parseLine(l) ?? []);
    if (steps.length) {
      for (const step of steps) {
        if (ctx.signal.aborted) return;
        if ("say" in step) demo.say(step.say);
        else await call(step.name, step.args);
      }
      return;
    }
    const url = ADDRESS.exec(ctx.prompt)?.[0];
    if (!url) return demo.say("Give me an address, and I will have a look.");
    const [title = ""] = (await call("open", { url })).split("\n");
    demo.say(`I read **${title}**. Tell me what to look for.`);
  } finally {
    await demo.close();
  }
}

function refOf(page: string, label: string): string | undefined {
  return [...page.matchAll(/\[([a-z]*\d+) [^\]"]*"([^"]*)"/g)].findLast((m) => m[2] === label)?.[1];
}
