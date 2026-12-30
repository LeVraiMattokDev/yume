import { PERSEIDS_EDITS, perseidsPoster } from "./mock-perseids.ts";
import { connectDemo } from "./mock-tools.ts";
import type { TurnContext, YumeMcpAccess } from "./types.ts";

/** The end of the prompt says when the user asked for a design (`turns.ts`); the Perseids, for a request in plain words. */
export const wantsDesign = (ctx: TurnContext) => /^\(The user wants .*\)$/m.test(ctx.prompt) || /\bperseids\b/i.test(ctx.prompt);

/** A design the way the guide asks for it: read, look at how others decided, make, look, correct. */
export async function playDesign(ctx: TurnContext, yume: YumeMcpAccess, wait: (ms: number) => Promise<void>): Promise<void> {
  const demo = await connectDemo(ctx, yume);
  const reading = () => wait(500);
  try {
    demo.say("I'll use Kyoto as the viewing location and plot a simulated night.");
    await demo.call("design_skill", { name: "start" }, reading);
    await demo.call("design_skill", { name: "color" }, reading);
    await demo.call("design_example", { name: "oompah" }, reading);
    demo.say("The best time to look up is 2 am. I'll put the hourly rates under Yume's painted sky.");
    await wait(600);
    const made = await demo.call("create_artifact", { title: "Perseids · Kyoto", kind: "html", template: "design", content: perseidsPoster() }, () => wait(2_600));
    const id = /\bart_[\w-]+/.exec(made)?.[0];
    await demo.call("look_at_artifact", { id, width: "both" });
    demo.say("On a phone the peak is hard to pick out. I'll highlight it in gold and label the units.");
    await demo.call("update_artifact", { id, edits: PERSEIDS_EDITS, note: "Highlight the peak and label the rate" }, () => wait(1_400));
    await demo.call("look_at_artifact", { id, width: "phone" });
    demo.say("The poster is ready. The peak of 68 meteors per hour is sample data, not a live forecast.");
  } finally {
    await demo.close();
  }
}
