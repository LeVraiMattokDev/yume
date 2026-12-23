import type { RoutineTrigger } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";

/* Reading of tool calls and requests, shared with the mobile app: nothing here may need a browser or Vite. */

export type AskKind = keyof Pick<Messages["baku"]["ask"], "buy" | "send" | "publish" | "delete" | "sign" | "upload" | "hand_over" | "routine">;
const ASK_KINDS: readonly string[] = ["buy", "send", "publish", "delete", "sign", "upload", "hand_over", "routine"] satisfies AskKind[];

/** A question of a Baku, read from its approval request. */
export interface BakuAsk {
  kind: AskKind;
  /** The button, the files, the title of the routine, what the user has to do. */
  about: string;
  site: string;
  trigger?: RoutineTrigger;
  prompt?: string;
}

export function askOf({ toolName, title, input }: { toolName: string; title: string; input?: unknown }): BakuAsk | null {
  const { kind, site, trigger, prompt } = (input ?? {}) as Partial<BakuAsk>;
  if (!toolName.startsWith("baku:") || !kind || !ASK_KINDS.includes(kind)) return null;
  return { kind, about: title.split(" · ").slice(1).join(" · "), site: site ?? "", trigger, prompt };
}

/** "Click · Sign in" with its verb in the reader's language. */
export function toolTitle(title: string, t: Messages): string {
  const [verb, ...rest] = title.split(" · ");
  return [t.message.verbs[verb!] ?? verb, ...rest].join(" · ");
}
