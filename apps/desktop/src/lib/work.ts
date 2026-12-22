import type { MessagePart } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";
import { isArtifactWrite } from "./artifacts.ts";
import { askOf } from "./baku.ts";
import { diffStats } from "./diff.ts";

export type ToolPart = Extract<MessagePart, { kind: "tool" }>;
export type ApprovalPart = Extract<MessagePart, { kind: "approval" }>;
type ReasoningPart = Extract<MessagePart, { kind: "reasoning" }>;

/** Something the agent did between two pieces of text. `answer`: what the user said when it asked for this call. */
export interface Step {
  part: ToolPart | ReasoningPart | ApprovalPart;
  answer?: ApprovalPart["status"];
}

export type Group = { kind: "work"; start: number; steps: Step[] } | { kind: "single"; index: number; part: MessagePart };

/** First of these fields the input of a call has as text. */
export function inputText(input: unknown, ...keys: string[]): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value === "string" && value) return value;
  }
  return undefined;
}

export const commandOf = (input: unknown) => inputText(input, "command", "CommandLine", "cmd");

/** Agents do not always title a call and the question about it the same way, so what they carry counts too. */
function isAbout(asked: ApprovalPart, tool: ToolPart): boolean {
  if (asked.title === tool.title || inputText(asked.input, "itemId") === tool.toolId) return true;
  const command = commandOf(asked.input);
  return command !== undefined && command === commandOf(tool.input);
}

/** The question asked about each call, by the index of the call: the closest one that is not taken yet. */
function questions(parts: MessagePart[]): Map<number, ApprovalPart> {
  const found = new Map<number, ApprovalPart>();
  parts.forEach((asked, at) => {
    if (asked.kind !== "approval") return;
    let best = -1;
    parts.forEach((part, i) => {
      if (part.kind !== "tool" || found.has(i) || !isAbout(asked, part)) return;
      if (best < 0 || Math.abs(i - at) < Math.abs(best - at)) best = i;
    });
    if (best >= 0) found.set(best, asked);
  });
  return found;
}

/**
 * Thinking and tool calls in a row form one block of work; text, open questions and notices stand
 * alone. An answered question becomes a word on its call. An artifact stands alone while it is
 * made; then its card says it, and only a failed call goes with the others.
 */
export function groupParts(parts: MessagePart[], streaming: boolean): Group[] {
  const groups: Group[] = [];
  const asked = questions(parts);
  const matched = new Set(asked.values());
  const work = (index: number, step: Step) => {
    const last = groups.at(-1);
    if (last?.kind === "work") last.steps.push(step);
    else groups.push({ kind: "work", start: index, steps: [step] });
  };
  parts.forEach((part, index) => {
    if (isArtifactWrite(part) && part.status !== "error") {
      if (part.status === "running" && streaming) groups.push({ kind: "single", index, part });
    } else if (part.kind === "tool") {
      const answer = asked.get(index)?.status;
      // While the user is asked, the card says it all.
      if (answer !== "pending") work(index, { part, answer });
    } else if (part.kind === "reasoning") {
      if (part.text.trim()) work(index, { part });
    } else if (part.kind === "approval" && part.status !== "pending" && !askOf(part)) {
      if (!matched.has(part)) work(index, { part, answer: part.status });
    } else if (part.kind !== "text" || part.text.trim()) groups.push({ kind: "single", index, part });
  });
  return groups;
}

/** What a call counts as in the line that sums up the work. */
export type Deed = keyof Messages["message"]["did"];

function deedOf({ title, category }: ToolPart): Deed {
  const verb = title.split(" · ", 1)[0];
  // Codex files its commands under what they do: a command all the same.
  if (verb === "Run" || category === "command") return "ran";
  switch (category) {
    case "read":
      return verb === "Read" ? "read" : verb === "List" ? "listed" : "used";
    case "edit":
      return verb === "Delete" ? "deleted" : "edited";
    case "search":
      return "searched";
    case "web":
      return "web";
    case "agent":
      return "delegated";
    case "plan":
      return "planned";
    default:
      return "used";
  }
}

/** The files of a call, each counted once however many times the agent comes back to it. Codex edits several at a time. */
function targetsOf({ title, input }: ToolPart): string[] {
  const { changes } = (input ?? {}) as { changes?: { path: string }[] };
  return Array.isArray(changes) && changes.length ? changes.map((c) => c.path) : [title.split(" · ").slice(1).join(" · ")];
}

const ON_FILES: ReadonlySet<Deed> = new Set(["read", "listed", "edited", "deleted"]);

export interface WorkSummary {
  /** In the order the agent first did them. */
  deeds: [deed: Deed, count: number][];
  additions: number;
  deletions: number;
  failed: number;
}

export function summarize(steps: Step[]): WorkSummary {
  const seen = new Map<Deed, Set<string>>();
  const summary: WorkSummary = { deeds: [], additions: 0, deletions: 0, failed: 0 };
  for (const { part, answer } of steps) {
    if (part.kind !== "tool") continue;
    const deed = deedOf(part);
    if (part.status === "error") summary.failed++;
    // A command that fails did run, unless the user refused it. A file that could not be read was not.
    if (part.status === "error" && (deed !== "ran" || answer === "denied" || answer === "expired")) continue;
    if (part.diff) {
      const { additions, deletions } = diffStats(part.diff);
      summary.additions += additions;
      summary.deletions += deletions;
    }
    const targets = seen.get(deed) ?? new Set();
    seen.set(deed, targets);
    for (const target of ON_FILES.has(deed) ? targetsOf(part) : [part.toolId]) targets.add(target);
  }
  summary.deeds = [...seen].map(([deed, targets]) => [deed, targets.size]);
  return summary;
}

/** "Read 2 files, ran 1 command". A step with nothing to count still counts as one. */
export function workSentence(steps: Step[], { deeds }: WorkSummary, t: Messages): string {
  if (steps.every(({ part }) => part.kind === "reasoning")) return t.message.thinking;
  const said = deeds.map(([deed, count]) => t.message.did[deed](count)).join(", ") || t.message.steps(steps.filter(({ part }) => part.kind !== "reasoning").length);
  return said.charAt(0).toUpperCase() + said.slice(1);
}
