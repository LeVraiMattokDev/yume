import { contextLimit, type ContextUsage, type ProviderInfo, type Thread } from "@yume/protocol";

export type ContextPart = "conversation" | "system" | "tools" | "memory" | "skills";

export interface ContextView {
  used: number;
  /** Tokens the session can hold before its agent compacts it; null when the agent does not say. */
  limit: number | null;
  /** Share of `limit` in use, 0 to 1; null without a limit. */
  fraction: number | null;
  /** What fills it, in display order; the conversation alone when the agent gives no detail. */
  parts: { id: ContextPart; tokens: number }[];
}

const ORDER: ContextPart[] = ["conversation", "tools", "system", "memory", "skills"];

/** Groups the agent's own categories ("system_tools", "mcp_tools", "memory_files"...) under a few names. */
function partOf(category: string): ContextPart {
  if (category.includes("instructions")) return "system";
  if (category.includes("tool")) return "tools";
  if (category.includes("memory")) return "memory";
  if (category.includes("skill") || category.includes("agent")) return "skills";
  return "system";
}

export function contextView(c: ContextUsage): ContextView {
  const limit = contextLimit(c);
  const sums = new Map<ContextPart, number>();
  let fixed = 0;
  for (const f of c.fixed ?? []) {
    const id = partOf(f.id);
    sums.set(id, (sums.get(id) ?? 0) + f.tokens);
    fixed += f.tokens;
  }
  sums.set("conversation", Math.max(0, c.usedTokens - fixed));
  return {
    used: c.usedTokens,
    limit,
    fraction: limit ? Math.min(1, c.usedTokens / limit) : null,
    parts: ORDER.flatMap((id) => (sums.get(id) ? [{ id, tokens: sums.get(id)! }] : [])),
  };
}

export const threadContext = (thread: Thread): ContextUsage | undefined => thread.sessions?.[thread.providerId]?.context;

/** Whether "Compact now" makes sense: an agent that can, with something said already. */
export function canCompact(thread: Thread | undefined, providers: ProviderInfo[]): boolean {
  if (!thread || thread.archivedAt || !threadContext(thread)) return false;
  return Boolean(providers.find((p) => p.id === thread.providerId)?.capabilities.compact);
}
