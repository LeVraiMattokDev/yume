import { connectDemo, parseLine } from "./mock-tools.ts";
import { LANTERN_PARTS, OPENING_PLAN, WINTER_EVENINGS, WINTER_PAGE, WINTER_SNOW } from "./mock-pages.ts";
import type { TurnContext, YumeMcpAccess } from "./types.ts";

type Edits = { old: string; new: string }[];

interface Task {
  request: RegExp;
  before: string;
  make: { title: string; kind: string; content: string } | { edits: Edits; note: string };
  after: string;
}

/** What the demo makes next to the conversation, for the shop of `scripts/demo-site.mjs`. */
const TASKS: Task[] = [
  {
    request: /evenings/i,
    before: "I will add them under the lanterns.",
    make: { edits: WINTER_EVENINGS, note: "The workshop evenings, under the lanterns" },
    after: "The three evenings are there, with the places left. They stay readable once the page is dark.",
  },
  {
    request: /snow/i,
    before: "A little snow, then, and only once night has come.",
    make: { edits: WINTER_SNOW, note: "Snow falls at night" },
    after: "Light the lanterns: it starts to snow with the third one. Nobody gets any who asked their system for less motion.",
  },
  {
    request: /winter page/i,
    before: "The shop sells light, so the page starts in daylight and night falls as the lanterns are lit.",
    make: { title: "Winter at Chochin", kind: "html", content: WINTER_PAGE },
    after: "Click a lantern to light it. Each one makes the sky a little darker, and the prices follow.",
  },
  {
    request: /parts of a lantern/i,
    before: "One drawing with the names around it will say it better than a list.",
    make: { title: "Parts of a lantern", kind: "svg", content: LANTERN_PARTS },
    after: "The workshop can print it as it is: it is a vector drawing.",
  },
  {
    request: /opening plan/i,
    before: "Here is a plan for the three weeks that are left.",
    make: { title: "Winter opening plan", kind: "markdown", content: OPENING_PLAN },
    after: "The **paper order** is the one thing that cannot wait: everything else depends on it.",
  },
];

/** The page a thread has, for the requests that change it. */
const pages = new Map<string, string>();

/** Whether the demo has something to make for this message; a message made of calls and `say ...` lines is played as it is. */
export function wantsArtifact(ctx: TurnContext): boolean {
  if (/^\w+_artifact \{/m.test(ctx.prompt)) return true;
  const task = TASKS.find((t) => t.request.test(ctx.prompt));
  return Boolean(task && ("kind" in task.make || pages.has(ctx.threadId)));
}

export async function playArtifact(ctx: TurnContext, yume: YumeMcpAccess, wait: (ms: number) => Promise<void>): Promise<void> {
  const demo = await connectDemo(ctx, yume);
  const write = (content: string) => () => wait(Math.min(3_200, 600 + content.length / 3));
  try {
    const task = TASKS.find((t) => t.request.test(ctx.prompt));
    if (!task) {
      for (const step of ctx.prompt.split("\n").flatMap((l) => parseLine(l.trim()) ?? [])) {
        if ("say" in step) demo.say(step.say);
        else await demo.call(step.name, step.args, () => wait(300));
      }
      return;
    }
    demo.say(task.before);
    await wait(500);
    if ("kind" in task.make) {
      const output = await demo.call("create_artifact", task.make, write(task.make.content));
      const id = /\bart_[\w-]+/.exec(output)?.[0];
      if (id && task.make.kind === "html") pages.set(ctx.threadId, id);
    } else {
      await demo.call("update_artifact", { id: pages.get(ctx.threadId), ...task.make }, write(task.make.edits.map((e) => e.new).join("")));
    }
    demo.say(task.after);
  } finally {
    await demo.close();
  }
}
