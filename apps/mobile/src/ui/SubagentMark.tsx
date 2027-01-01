import { useEffect } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import type { AgentState } from "@yume/desktop/src/lib/sidebar.ts";
import { Icon } from "./Icon.tsx";
import { alpha, RADIUS, WHITE } from "./palette.ts";
import { useColors } from "./theme.tsx";

const SIZE = 18;

/** Live state of a sub-agent, as on the desktop: each one has its own shape, not only its color. */
export function SubagentMark({ state }: { state: AgentState }) {
  const c = useColors();
  const disc = { width: SIZE, height: SIZE, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" } as const;
  if (state === "running") return <Running disc={disc} />;
  const look = {
    waiting: { icon: "hand", fill: c.glow, color: c.nightDeep },
    failed: { icon: "close", fill: c.ember, color: WHITE },
    done: { icon: "check", fill: c.cloudLine, color: c.leafInk },
    archived: { icon: "archive", fill: "transparent", color: c.inkMute },
  } as const;
  const { icon, fill, color } = look[state];
  return (
    <View key={state} style={{ ...disc, backgroundColor: fill }}>
      <Icon name={icon} size={14} color={color} />
    </View>
  );
}

function Running({ disc }: { disc: object }) {
  const c = useColors();
  const still = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = still ? 1 : withRepeat(withTiming(0.35, { duration: 700 }), -1, true);
  }, [still, pulse]);
  const motion = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <View style={disc}>
      <Animated.View style={[{ position: "absolute", width: SIZE, height: SIZE, borderRadius: RADIUS.full, backgroundColor: alpha(c.sky, 0.3) }, motion]} />
      <View style={{ width: 8, height: 8, borderRadius: RADIUS.full, backgroundColor: c.sky }} />
    </View>
  );
}
