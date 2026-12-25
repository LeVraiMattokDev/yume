import type { ReactNode } from "react";
import { agentColor } from "../../lib/usage.ts";

/** One simple shape per agent, on a 20 px grid like the icon set. */
const SHAPES: Record<string, ReactNode> = {
  "claude-code": <path d="M10 4.5v11M4.5 10h11M6.1 6.1l7.8 7.8M13.9 6.1l-7.8 7.8" />,
  codex: <path d="m5.5 6.5 3.5 3.5-3.5 3.5M11 13.5h4" />,
  gemini: <path d="M10 3.5c.6 4.2 2.3 5.9 6.5 6.5-4.2.6-5.9 2.3-6.5 6.5-.6-4.2-2.3-5.9-6.5-6.5 4.2-.6 5.9-2.3 6.5-6.5Z" fill="currentColor" strokeWidth="1" />,
  cursor: <path d="M6 5 15 9.7l-4 1.3-2 3.9L6 5Z" fill="currentColor" />,
  antigravity: <path d="M4.5 14.5c3 0 3-8.5 5.5-8.5s2.5 8.5 5.5 8.5" />,
  "mistral-vibe": <path d="M4 8h7.5a2.25 2.25 0 1 0-2.2-2.7M4 12h9.5a2.25 2.25 0 1 1-2.2 2.7" />,
};

/** An agent on a tile of its color in the charts. */
export function AgentMark({ id, size = 20 }: { id: string; size?: number }) {
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-icon text-cloud" style={{ width: size, height: size, background: agentColor(id) }}>
      <svg width={size * 0.8} height={size * 0.8} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {SHAPES[id] ?? <circle cx="10" cy="10" r="3" fill="currentColor" />}
      </svg>
    </span>
  );
}
