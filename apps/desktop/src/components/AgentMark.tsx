import { agentLogo } from "../lib/agentLogos.ts";
import { IconTerminal } from "./icons.tsx";

export function AgentMark({ id, size = 16 }: { id: string; size?: number }) {
  const src = agentLogo(id);
  if (!src) return <IconTerminal aria-hidden width={size} height={size} className="shrink-0" />;
  return (
    <img
      alt=""
      src={src}
      width={size}
      height={size}
      className="inline-block shrink-0 object-contain align-middle"
      style={id === "cursor" ? { background: "white", borderRadius: 3 } : undefined}
    />
  );
}
