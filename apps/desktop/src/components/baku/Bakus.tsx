import type { Thread } from "@yume/protocol";
import { Den } from "./Den.tsx";
import { BakuRoom } from "./Room.tsx";

export { BakuMaker } from "./BakuMaker.tsx";

/** The Bakus in the main area: all of them, or the room of the one whose conversation is open. */
export function Bakus({ thread }: { thread: Thread | undefined }) {
  return thread ? <BakuRoom thread={thread} /> : <Den />;
}
