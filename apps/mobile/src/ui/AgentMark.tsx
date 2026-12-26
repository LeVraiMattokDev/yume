import { Image } from "expo-image";
import { agentLogo } from "@yume/desktop/src/lib/agentLogos.ts";
import { Icon } from "./Icon.tsx";
import { useColors } from "./theme.tsx";

export function AgentMark({ id, size = 18 }: { id: string; size?: number }) {
  const c = useColors();
  const source = agentLogo(id);
  if (!source) return <Icon name="terminal" size={size} color={c.inkMute} />;
  return (
    <Image
      accessible={false}
      source={source}
      contentFit="contain"
      style={{ width: size, height: size, backgroundColor: id === "cursor" ? "white" : undefined, borderRadius: id === "cursor" ? 3 : 0 }}
    />
  );
}
