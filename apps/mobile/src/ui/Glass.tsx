import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, StyleSheet, View, type ViewProps } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import { useLook } from "./theme.tsx";

const supported = Platform.OS === "ios" && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
const Enabled = createContext(false);

export function GlassProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (!supported) return;
    let initial = true;
    const sub = AccessibilityInfo.addEventListener("reduceTransparencyChanged", (reduced) => {
      initial = false;
      setEnabled(!reduced);
    });
    void AccessibilityInfo.isReduceTransparencyEnabled().then((reduced) => {
      if (initial) setEnabled(!reduced);
    }).catch(() => {});
    return () => {
      initial = false;
      sub.remove();
    };
  }, []);
  return <Enabled.Provider value={enabled}>{children}</Enabled.Provider>;
}

export const useGlass = () => useContext(Enabled);

type GlassProps = { radius: number; tint?: string; fallback?: string; night?: boolean; interactive?: boolean };

/** A single material for grouped controls, without layering glass on glass. */
export function GlassPanel({ radius, tint, fallback, night, children, ...view }: GlassProps & ViewProps) {
  return (
    <View {...view}>
      <Glass radius={radius} tint={tint} fallback={fallback} night={night} />
      <Enabled.Provider value={false}>{children}</Enabled.Provider>
    </View>
  );
}

/** A separate backdrop keeps inputs mounted when accessibility preferences change. */
export function Glass({ radius, tint, fallback, night, interactive }: GlassProps) {
  const { dark } = useLook();
  const enabled = useGlass();
  const still = useReducedMotion();
  const style = [StyleSheet.absoluteFill, { borderRadius: radius }];
  if (!enabled) return fallback ? <View pointerEvents="none" style={[style, { backgroundColor: fallback }]} /> : null;
  return (
    <GlassView
      pointerEvents={interactive ? "auto" : "none"}
      isInteractive={Boolean(interactive && !still)}
      accessible={false}
      glassEffectStyle="regular"
      colorScheme={night || dark ? "dark" : "light"}
      tintColor={tint}
      style={style}
    />
  );
}
