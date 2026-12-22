import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ArtifactService } from "../artifacts.ts";
import {
  EXAMPLE_NAMES,
  exampleIndex,
  exampleNotes,
  readExample,
  readSkill,
  SKILL_NAMES,
  skillIndex,
} from "../design/library.ts";
import { SCREENS, type Look, type Looker, type ScreenName } from "../design/look.ts";
import { ownArtifact } from "./artifact-tools.ts";

export const DESIGN_INSTRUCTIONS =
  'Before you make something people look at (a page, an app screen, a dashboard, a poster), read design_skill, then a design_example, and create the artifact with template "design". ' +
  "look_at_artifact then shows you the result: correct what you see before you answer.";

export interface DesignToolDeps {
  artifacts: ArtifactService;
  looker: Looker;
  /** Address of the frame artifacts run in, as this machine reaches it. */
  frameUrl: string;
}

const text = (value: string) => ({ type: "text" as const, text: value });
const readOnly = { readOnlyHint: true, openWorldHint: false };

/** The design tools of the agent that works in `threadId`: the guide, its examples, and eyes. */
export function registerDesignTools(server: McpServer, { artifacts, looker, frameUrl }: DesignToolDeps, threadId: string) {
  server.registerTool(
    "design_skill",
    {
      description:
        "Yume's design guide, for anything whose look matters: an artifact, or the interface of the project. " +
        "Without a name: the order of work and the list of skills. With a name: that skill, two minutes of reading.",
      inputSchema: z.object({ name: z.enum(SKILL_NAMES).optional() }),
      annotations: readOnly,
    },
    async ({ name }) => ({ content: [text(name ? readSkill(name) : skillIndex())] }),
  );

  server.registerTool(
    "design_example",
    {
      description:
        "Complete pages with a strong design, to learn how their decisions were made, not to copy them. " +
        "Without a name: what each one teaches. With a name: why it works, and its whole source.",
      inputSchema: z.object({ name: z.enum(EXAMPLE_NAMES).optional() }),
      annotations: readOnly,
    },
    async ({ name }) => ({ content: name ? [text(exampleNotes(name)), text(readExample(name))] : [text(exampleIndex())] }),
  );

  server.registerTool(
    "look_at_artifact",
    {
      description:
        "Pictures of an html or svg artifact as the user sees it, screen after screen, on a desktop and on a phone, with its script errors. " +
        "Use it after each version of something visual: the source does not show what is wrong with it.",
      inputSchema: z.object({
        id: z.string(),
        width: z.enum(["desktop", "phone", "both"]).default("both"),
        from: z.number().int().min(0).optional().describe("Starts lower down a long page, in pixels"),
      }),
      annotations: readOnly,
    },
    async ({ id, width, from }) => {
      const { kind, title, version } = ownArtifact(artifacts, threadId, id);
      if (kind !== "html" && kind !== "svg") throw new Error(`"${title}" is text (${kind}): there is nothing to look at.`);
      const screens: ScreenName[] = width === "both" ? ["desktop", "phone"] : [width];
      const looks = await looker.look(frameUrl, { kind, content: artifacts.read(id).content, from }, screens);
      return {
        content: [
          ...looks.flatMap((look) => [
            text(describeLook(look)),
            ...look.pictures.map(({ jpeg }) => ({ type: "image" as const, data: jpeg, mimeType: "image/jpeg" })),
          ]),
          text(
            `Version ${version}. Check on both widths: the most important thing is what the eye meets first, nothing is cut, covered or too pale to read, spaces and sizes repeat on purpose, no text is there to fill. Then correct the weakest part.`,
          ),
        ],
      };
    },
  );
}

function describeLook({ screen, height, pictures, problems }: Look): string {
  const { width, height: visible } = SCREENS[screen];
  const seen = pictures.at(-1)!.top + visible;
  return [
    `${screen === "phone" ? "Phone" : "Desktop"}, ${width} by ${visible}. The page is ${height} px high; pictures from ${pictures.map((p) => p.top).join(", ")} px.`,
    ...(seen < height ? [`Not shown: what is under ${seen} px (from: ${seen}).`] : []),
    ...problems.map((problem) => `- ${problem}`),
  ].join("\n");
}

const CALL = /^(?:mcp[\s_·]+)?(?:yume[\s_.:/·]+)?(design_skill|design_example|look_at_artifact)(?:-\d.*)?$/i;

/** How a call to one of these tools reads in the thread, whatever the agent calls its tools. Null for any other. */
export function describeDesignCall(call: { toolId: string; name: string; title: string; input?: unknown }) {
  const tool = [call.name, call.title, call.toolId].flatMap((value) => CALL.exec(value)?.[1] ?? [])[0]?.toLowerCase();
  if (!tool) return null;
  const { name, width } = (call.input ?? {}) as { name?: string; width?: string };
  const detail = name ? ` · ${name}` : "";
  const title =
    tool === "design_skill"
      ? `Design guide${detail}`
      : tool === "design_example"
        ? `Example${detail}`
        : { phone: "Look on a phone", desktop: "Look on a computer" }[width ?? ""] ?? "Look at the design";
  return { title, category: "read" as const };
}
