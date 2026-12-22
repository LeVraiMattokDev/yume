import { RIVER_CORRECTIONS, RIVER_POSTER } from "./mock-river.ts";
import { connectDemo } from "./mock-tools.ts";
import type { TurnContext, YumeMcpAccess } from "./types.ts";

/** The end of the prompt says when the user asked for a design (`turns.ts`); the river, for a request in plain words. */
export const wantsDesign = (ctx: TurnContext) => /^\(The user wants .*\)$/m.test(ctx.prompt) || /lanterns? .*\briver\b/i.test(ctx.prompt);

/** A design the way the guide asks for it: read, look at how others decided, make, look, correct. */
export async function playDesign(ctx: TurnContext, yume: YumeMcpAccess, wait: (ms: number) => Promise<void>): Promise<void> {
  const demo = await connectDemo(ctx, yume);
  const reading = () => wait(500);
  try {
    demo.say("A poster is one picture that says it all. I will look for that picture first.");
    await demo.call("design_skill", { name: "start" }, reading);
    await demo.call("design_skill", { name: "color" }, reading);
    await demo.call("design_example", { name: "oompah" }, reading);
    demo.say("The words will do what the lanterns do: come down the river, small and far at the top, large and close at the bottom.");
    await wait(600);
    const made = await demo.call("create_artifact", { title: "Lanterns on the river", kind: "html", template: "design", content: RIVER_POSTER }, () => wait(2_600));
    const id = /\bart_[\w-]+/.exec(made)?.[0];
    await demo.call("look_at_artifact", { id, width: "both" });
    demo.say("On a phone the last word falls out of the picture. And these lanterns are nobody's: the names people write on them are missing.");
    await demo.call("update_artifact", { id, edits: RIVER_CORRECTIONS, note: "Whole on a phone, and a name on each lantern" }, () => wait(1_400));
    await demo.call("look_at_artifact", { id, width: "phone" });
    demo.say("The poster is ready, for the window and for a phone. The mill bridge and the date are guesses: tell me the real ones.");
  } finally {
    await demo.close();
  }
}
