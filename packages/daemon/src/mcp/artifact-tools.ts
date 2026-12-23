import type { McpServer } from "@modelcontextprotocol/server";
import { ARTIFACT_KINDS, ARTIFACT_MAX, ARTIFACT_TEMPLATES, ARTIFACT_TITLE_MAX, ARTIFACT_WRITES, type Artifact } from "@yume/protocol";
import { z } from "zod";
import type { ArtifactService } from "../artifacts.ts";
import { reviewApart } from "../design/review-thread.ts";
import type { Store } from "../store.ts";

const PAGE_RULES =
  "html is one whole document, with its CSS and JavaScript inside. It runs in a sandbox: scripts and styles may come from https://cdnjs.cloudflare.com and fonts from " +
  "Google Fonts, nothing else is reachable. No other request (fetch fails), pictures as inline SVG or data: URLs, no localStorage, cookies or IndexedDB: keep the state in memory. " +
  "It is seen on a phone, a tablet and a desktop, so let it adapt.";

const title = z.string().trim().min(1).max(ARTIFACT_TITLE_MAX);
const text = (...values: string[]) => ({ content: values.map((value) => ({ type: "text" as const, text: value })) });

/** After a rewind or a compaction the agent may not know its artifacts any more: the refusal lists them. */
export function ownArtifact(artifacts: ArtifactService, threadId: string, id: string): Artifact {
  const mine = artifacts.list(threadId);
  const artifact = mine.find((a) => a.id === id);
  if (artifact) return artifact;
  const known = mine.map((a) => `- ${a.id}: ${describe(a)}`);
  throw new Error([`No artifact ${id} in this conversation.`, ...(known.length ? ["It has:", ...known] : ["It has none yet."])].join("\n"));
}

/** What a design is told once saved: what its source already shows, and to go and see. */
async function designRemarks({ kind }: Artifact, content: string): Promise<string[]> {
  const remarks = kind === "html" ? await reviewApart(content) : [];
  return [
    ...(remarks.length ? ["", "Seen in the source, to correct unless it is meant:", ...remarks.map((remark) => `- ${remark}`), ""] : []),
    "Now call look_at_artifact: judge the pictures before you answer.",
  ];
}

/** Whether a thread was started from another one, or from one of its sub-threads. */
export function isBelow(store: Store, id: string, ancestor: string): boolean {
  const parent = store.getThread(id)?.parentThreadId;
  return parent ? parent === ancestor || isBelow(store, parent, ancestor) : false;
}

/** The artifact tools of the agent that works in `threadId`. */
export function registerArtifactTools(server: McpServer, { artifacts, store }: { artifacts: ArtifactService; store: Store }, threadId: string) {
  const own = (id: string) => ownArtifact(artifacts, threadId, id);

  /** What the agent is told once a version is saved. */
  const saved = async (artifact: Artifact, content: string) => {
    const lines = [
      `Saved: ${describe(artifact)}. Its id is ${artifact.id}.`,
      "The user sees it next to the conversation: do not repeat its content in the reply, a sentence is enough. Change it with update_artifact rather than making another one.",
      ...(artifact.template === "design" ? await designRemarks(artifact, content) : []),
    ];
    return text(lines.join("\n"));
  };

  server.registerTool(
    "create_artifact",
    {
      description:
        "Makes an artifact: a page, a drawing, a document or a piece of code, shown live in a panel next to the conversation and improved version after version. " +
        "For something the user will keep, look at or reuse: a page, a prototype, a diagram, a report, a script that stands on its own. " +
        "Not for a short answer or a few lines of code, which go in the reply, nor for a file of the project, which goes in the project. " +
        PAGE_RULES,
      inputSchema: z.object({
        title: title.describe("Short name, as the user will read it"),
        kind: z.enum(ARTIFACT_KINDS).describe("html: a page or a small app. svg: one <svg> drawing. markdown: a document. code: any other text"),
        content: z.string().max(ARTIFACT_MAX).describe("The whole content, never shortened"),
        language: z.string().max(30).optional().describe('For kind=code: "ts", "python"...'),
        template: z.enum(ARTIFACT_TEMPLATES).optional().describe("design: a page, a screen or a drawing whose look matters. Read design_skill before you write it"),
      }),
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    async (input) => {
      if (input.kind === "svg") checkSvg(input.content);
      return saved(artifacts.create(threadId, input), input.content);
    },
  );

  server.registerTool(
    "update_artifact",
    {
      description:
        "Saves a new version of an artifact of this conversation. Give either edits (best for a small change) or the whole content. " +
        "The user may have gone back to an older version since: when an edit is refused, read_artifact gives the content as it is now.",
      inputSchema: z.object({
        id: z.string(),
        edits: z
          .array(z.object({ old: z.string().min(1).max(ARTIFACT_MAX), new: z.string().max(ARTIFACT_MAX) }))
          .min(1)
          .max(100)
          .optional()
          .describe("Exact replacements, applied in order. Each old must be in the content exactly once: take in what surrounds it when it is not"),
        content: z.string().max(ARTIFACT_MAX).optional().describe("The whole new content, never shortened"),
        title: title.optional().describe("Only to rename it"),
        note: z.string().trim().max(200).optional().describe("What changed, in a few words the user will read"),
      }),
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    async ({ id, edits, content, title, note }) => {
      const artifact = own(id);
      if ((edits === undefined) === (content === undefined)) throw new Error("Give either edits or content.");
      const current = artifacts.read(id).content;
      const next = content ?? applyEdits(current, edits!);
      if (next === current) throw new Error("Nothing changed: this is already the content of the last version.");
      if (artifact.kind === "svg") checkSvg(next);
      return saved(artifacts.update(id, { content: next, title, note: note || undefined }), next);
    },
  );

  server.registerTool(
    "read_artifact",
    {
      description: "Reads an artifact of this conversation or of its sub-threads, as it is now or in one of its older versions.",
      inputSchema: z.object({ id: z.string(), version: z.number().int().min(1).optional() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id, version }) => {
      const artifact = artifacts.list().find((a) => a.id === id && isBelow(store, a.threadId, threadId)) ?? own(id);
      const read = artifacts.read(id, version);
      return text(`${describe(artifact)}${read.version === artifact.version ? "" : `. Older version ${read.version}`}:`, read.content);
    },
  );
}

const describe = (a: Artifact) => `"${a.title}" (${a.kind}), version ${a.version}`;

function checkSvg(content: string) {
  if (!/<svg[\s>]/i.test(content)) throw new Error("An svg artifact is one <svg> element.");
}

/** Where an ambiguous edit is found: named up to this many times, and not looked for further. */
const MAX_PLACES = 10;

const squash = (value: string) => value.replace(/\s+/g, " ");

/** All of them or none: the message says which one failed, and why. */
export function applyEdits(content: string, edits: { old: string; new: string }[]): string {
  let next = content;
  for (const [i, edit] of edits.entries()) {
    const refuse = (why: string) => new Error(`Edit ${i + 1} of ${edits.length}: ${why} Nothing was changed.`);
    const at = next.indexOf(edit.old);
    if (at < 0) {
      const spaced = squash(next).includes(squash(edit.old).trim());
      throw refuse(spaced ? "old is there with other spaces or line breaks: copy them exactly." : "old is not in the content.");
    }
    const places = [at];
    while (places.length <= MAX_PLACES) {
      const more = next.indexOf(edit.old, places.at(-1)! + 1);
      if (more < 0) break;
      places.push(more);
    }
    if (places.length > 1) {
      const lines = places.slice(0, MAX_PLACES).map((place) => next.slice(0, place).split("\n").length);
      const times = places.length > MAX_PLACES ? `more than ${MAX_PLACES} times (first on lines` : `${places.length} times (lines`;
      throw refuse(`old is there ${times} ${lines.join(", ")}): take in what surrounds the right one.`);
    }
    next = next.slice(0, at) + edit.new + next.slice(at + edit.old.length);
  }
  return next;
}

/** Each agent writes the name of a tool its own way: "mcp__yume__create_artifact", "MCP · yume · create_artifact", "mcp_yume_create_artifact-17". */
const CALL = /^(?:mcp[\s_·]+)?(?:yume[\s_.:/·]+)?(create|update)_artifact(?:-\d.*)?$/i;

/**
 * How a call that makes an artifact is kept in the thread: under one name, and without the content, which
 * would be saved and sent again with every message. Null for any other tool.
 */
export function describeArtifactCall(call: { toolId: string; name: string; title: string; input?: unknown }) {
  const [, verb] = CALL.exec(call.name) ?? CALL.exec(call.title) ?? CALL.exec(call.toolId) ?? [];
  if (!verb) return null;
  const { id, title, kind } = (call.input ?? {}) as Record<string, unknown>;
  return {
    name: ARTIFACT_WRITES[verb.toLowerCase() as keyof typeof ARTIFACT_WRITES],
    title: typeof title === "string" ? `Artifact · ${title}` : "Artifact",
    input: { id, title, kind },
  };
}
