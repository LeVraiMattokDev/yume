interface Input {
  name?: string;
  width?: string;
}

const about = (title: string, { name }: Input) => (name ? `${title} · ${name}` : title);

/** What Yume gives its agents to read, as the thread names it. */
const TITLES: Record<string, (input: Input) => string> = {
  design_skill: (input) => about("Design guide", input),
  design_example: (input) => about("Example", input),
  look_at_artifact: ({ width }) => ({ phone: "Look on a phone", desktop: "Look on a computer" })[width ?? ""] ?? "Look at the design",
  read_artifact: () => "Artifact source",
  chat_ui_guide: () => "Interface guide",
};
const CALL = new RegExp(`^(?:mcp[\\s_·]+)?(?:yume[\\s_.:/·]+)?(${Object.keys(TITLES).join("|")})(?:-\\d.*)?$`, "i");

/** How a call to one of these tools reads in the thread, whatever the agent calls its tools. Null for any other. */
export function describeReading(call: { toolId: string; name: string; title: string; input?: unknown }) {
  const tool = [call.name, call.title, call.toolId].flatMap((value) => CALL.exec(value)?.[1] ?? [])[0]?.toLowerCase();
  return tool ? { title: TITLES[tool]!((call.input ?? {}) as Input), category: "read" as const } : null;
}
