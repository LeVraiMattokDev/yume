import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { TurnContext, YumeMcpAccess } from "./types.ts";

/** What the demo agent does when it uses Yume's tools: it goes through the MCP server, like a real one. */
export async function connectDemo(ctx: TurnContext, yume: YumeMcpAccess) {
  const client = new Client({ name: "yume-demo-agent", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(yume.url), { requestInit: { headers: yume.headers } }));
  let seq = 0;
  let answered = false;

  const say = (text: string) => {
    ctx.emit({ type: "text.delta", text: `${answered ? "\n\n" : ""}${text}` });
    answered = true;
  };

  /** `writing`: how long the agent takes to write the call, once it is announced. */
  const call = async (name: string, args: Record<string, unknown>, writing?: () => Promise<void>) => {
    const toolId = `${ctx.turnId}-${++seq}`;
    ctx.emit({ type: "tool.start", toolId, name: `mcp__yume__${name}`, title: `MCP · yume · ${name}`, category: "mcp", input: args });
    await writing?.();
    const result = await client.callTool({ name, arguments: args }, { signal: ctx.signal, timeout: 3_600_000 });
    const output = (result.content as { text?: string }[]).map((c) => c.text ?? "(picture)").join("\n");
    ctx.emit({ type: "tool.end", toolId, output, isError: Boolean(result.isError) });
    return output;
  };

  return { say, call, close: () => client.close() };
}

/** One line of a script: `click {"ref": "@Send"}`. */
const CALL = /^(\w+) (\{.*\})$/;

export function parseLine(line: string): { say: string } | { name: string; args: Record<string, unknown> } | null {
  if (line.startsWith("say ")) return { say: line.slice(4) };
  const [, name, args] = CALL.exec(line) ?? [];
  return name ? { name, args: JSON.parse(args!) as Record<string, unknown> } : null;
}
