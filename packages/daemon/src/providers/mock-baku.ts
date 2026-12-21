import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { TurnContext, YumeMcpAccess } from "./types.ts";

/** One line of a script: `click {"ref": "@Send"}`. A name after @ stands for the control read with it. */
const CALL = /^(\w+) (\{.*\})$/;
const ADDRESS = /https?:\/\/[^\s)]+/;

/**
 * Demo agent of a Baku: goes through Yume's MCP server like a real one, so its browser, its questions
 * to the user and its memory are the real thing. A message made of calls and `say ...` lines is played
 * line by line; any other one opens the address it holds.
 */
export async function playBaku(ctx: TurnContext, yume: YumeMcpAccess): Promise<void> {
  const client = new Client({ name: "yume-demo-agent", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(yume.url), { requestInit: { headers: yume.headers } }));
  let seq = 0;
  let page = "";
  let answered = false;

  const say = (text: string) => {
    ctx.emit({ type: "text.delta", text: `${answered ? "\n\n" : ""}${text}` });
    answered = true;
  };

  const call = async (name: string, args: Record<string, unknown>) => {
    if (typeof args.ref === "string" && args.ref.startsWith("@")) args.ref = refOf(page, args.ref.slice(1)) ?? args.ref;
    const toolId = `${ctx.turnId}-${++seq}`;
    ctx.emit({ type: "tool.start", toolId, name: `mcp__yume__${name}`, title: `MCP · yume · ${name}`, category: "mcp", input: args });
    const result = await client.callTool({ name, arguments: args }, { signal: ctx.signal, timeout: 3_600_000 });
    const output = (result.content as { text?: string }[]).map((c) => c.text ?? "(picture)").join("\n");
    // An action only answers with what changed on the page.
    page = name === "open" ? output : `${page}\n${output}`;
    ctx.emit({ type: "tool.end", toolId, output, isError: Boolean(result.isError) });
    return output;
  };

  try {
    const lines = ctx.prompt.split("\n").map((l) => l.trim());
    if (lines.some((l) => CALL.test(l) || l.startsWith("say "))) {
      for (const line of lines) {
        if (ctx.signal.aborted) return;
        const [, name, args] = CALL.exec(line) ?? [];
        if (name) await call(name, JSON.parse(args!) as Record<string, unknown>);
        else if (line.startsWith("say ")) say(line.slice(4));
      }
      return;
    }
    const url = ADDRESS.exec(ctx.prompt)?.[0];
    if (!url) return say("Give me an address, and I will have a look.");
    const [title = ""] = (await call("open", { url })).split("\n");
    say(`I read **${title}**. Tell me what to look for.`);
  } finally {
    await client.close();
  }
}

function refOf(page: string, label: string): string | undefined {
  return [...page.matchAll(/\[([a-z]?\d+) [^\]"]*"([^"]*)"/g)].findLast((m) => m[2] === label)?.[1];
}
