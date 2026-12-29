import type { MessagePart } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";
import { isArtifactWrite } from "./artifacts.ts";
import { diffStats } from "./diff.ts";
import { askOf } from "./requests.ts";

export type ToolPart = Extract<MessagePart, { kind: "tool" }>;
export type ApprovalPart = Extract<MessagePart, { kind: "approval" }>;
type ReasoningPart = Extract<MessagePart, { kind: "reasoning" }>;

/** Something the agent did between two pieces of text. `answer`: what the user said when it asked for this call. */
export interface Step {
  part: ToolPart | ReasoningPart | ApprovalPart;
  answer?: ApprovalPart["status"];
}

/** `start`: where the block begins, the same while it grows. `about`: the call an open question is about. */
export type Group = { kind: "work"; start: number; steps: Step[] } | { kind: "single"; index: number; part: MessagePart; about?: ToolPart };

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

/** All that an MCP tool is asked to do, null for the other tools. What it calls a command is not one for the shell. */
export const mcpInputOf = ({ title, input }: { title: string; input?: unknown }) => (title.startsWith("MCP · ") && input != null ? JSON.stringify(input, null, 2) : null);

/** What a command is for, in the words of the agent: Claude Code describes each one, Codex says why it asks. */
export const purposeOf = (call: { title: string; input?: unknown }) => (commandOf(call.input) && !mcpInputOf(call) ? inputText(call.input, "description", "reason") : undefined);

/** For a question that does not name its call. Titles are cut, and agents do not always give both the same one: the whole commands decide when there are two. */
function isAbout(asked: ApprovalPart, tool: ToolPart): boolean {
  const [wanted, ran] = [commandOf(asked.input), commandOf(tool.input)];
  return wanted && ran ? wanted === ran : asked.title === tool.title;
}

/** The question asked about each call, by the index of the call: the one it names, else the closest one that is not taken yet. */
function questions(parts: MessagePart[]): Map<number, ApprovalPart> {
  const found = new Map<number, ApprovalPart>();
  parts.forEach((asked, at) => {
    if (asked.kind !== "approval") return;
    // From one place to the next around the question: its call is rarely far, and a reply can have thousands.
    for (let away = 1; away < parts.length; away++) {
      for (const index of [at - away, at + away]) {
        const part = parts[index];
        if (part?.kind !== "tool" || !(asked.toolId ? part.toolId === asked.toolId : !found.has(index) && isAbout(asked, part))) continue;
        found.set(index, asked);
        return;
      }
    }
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
  const callOf = new Map([...asked].map(([index, question]) => [question, parts[index] as ToolPart]));
  let start = 0;
  const work = (step: Step) => {
    const last = groups.at(-1);
    if (last?.kind === "work") last.steps.push(step);
    else groups.push({ kind: "work", start, steps: [step] });
  };
  const single = (index: number, part: MessagePart, about?: ToolPart) => {
    groups.push({ kind: "single", index, part, about });
    start = index + 1;
  };
  parts.forEach((part, index) => {
    if (isArtifactWrite(part) && part.status !== "error") {
      if (part.status === "running" && streaming) single(index, part);
    } else if (part.kind === "tool") {
      const answer = asked.get(index)?.status;
      // While the user is asked, the card shows it.
      if (answer !== "pending") work({ part, answer });
    } else if (part.kind === "reasoning") {
      if (part.text.trim()) work({ part });
    } else if (part.kind === "approval") {
      const about = callOf.get(part);
      if (part.status === "pending" || askOf(part)) single(index, part, about);
      else if (!about) work({ part, answer: part.status });
    } else if (part.kind !== "text" || part.text.trim()) single(index, part);
  });
  return groups;
}

/** Where a group begins in its reply, the same while it grows. */
export const placeOf = (group: Group) => (group.kind === "work" ? group.start : group.index);

/** Parts of a reply in one stretch. */
const STRETCH = 100;

/** A long reply cut in stretches, each with the same groups while it grows. */
export function stretchesOf(groups: Group[]): Group[][] {
  const stretches: Group[][] = [];
  for (const group of groups) (stretches[Math.floor(placeOf(group) / STRETCH)] ??= []).push(group);
  return stretches;
}

/** Whether two groups show the same things: they are made anew each time the reply grows. */
export function sameGroup(a: Group, b: Group): boolean {
  if (a.kind === "single") return b.kind === "single" && a.index === b.index && a.part === b.part && a.about === b.about;
  return b.kind === "work" && a.start === b.start && a.steps.length === b.steps.length && a.steps.every(({ part, answer }, i) => part === b.steps[i]!.part && answer === b.steps[i]!.answer);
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

const ON_FILES: ReadonlySet<Deed> = new Set(["read", "listed", "edited", "deleted"]);

/** What a call did, and to what: a file counts once however many times the agent comes back to it. Codex changes several at a time. */
function deedsOf(tool: ToolPart): [Deed, target: string][] {
  const { changes } = (tool.input ?? {}) as { changes?: { path: string; kind?: string }[] };
  if (tool.category === "edit" && Array.isArray(changes) && changes.length) return changes.map((c) => [c.kind === "delete" ? "deleted" : "edited", c.path]);
  const deed = deedOf(tool);
  return [[deed, ON_FILES.has(deed) ? tool.title.split(" · ").slice(1).join(" · ") : tool.toolId]];
}

export interface WorkSummary {
  /** In the order the agent first did them. */
  deeds: [deed: Deed, count: number][];
  additions: number;
  deletions: number;
  failed: number;
  /** Went well, with something to read in their output. */
  warned: number;
}

export function summarize(steps: Step[]): WorkSummary {
  const seen = new Map<Deed, Set<string>>();
  const summary: WorkSummary = { deeds: [], additions: 0, deletions: 0, failed: 0, warned: 0 };
  for (const { part, answer } of steps) {
    if (part.kind !== "tool") continue;
    if (part.status === "error") summary.failed++;
    if (part.warning) summary.warned++;
    if (answer === "denied" || answer === "expired") continue;
    // A command that fails did run. A file that could not be read was not.
    if (part.status === "error" && deedOf(part) !== "ran") continue;
    if (part.diff) {
      const { additions, deletions } = diffStats(part.diff);
      summary.additions += additions;
      summary.deletions += deletions;
    }
    for (const [deed, target] of deedsOf(part)) seen.set(deed, (seen.get(deed) ?? new Set()).add(target));
  }
  summary.deeds = [...seen].map(([deed, targets]) => [deed, targets.size]);
  return summary;
}

/** "Read 2 files, ran 1 command". A step with nothing to count still counts as one. */
export function workSentence(steps: Step[], { deeds }: WorkSummary, t: Messages): string {
  if (steps.every(({ part }) => part.kind === "reasoning")) return t.message.thought;
  const said = deeds.map(([deed, count]) => t.message.did[deed](count)).join(", ") || t.message.steps(steps.filter(({ part }) => part.kind !== "reasoning").length);
  return said.charAt(0).toUpperCase() + said.slice(1);
}
