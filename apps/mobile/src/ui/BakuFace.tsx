import { useEffect } from "react";
import { StyleSheet } from "react-native";
import { Image } from "expo-image";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Ellipse, G, Path } from "react-native-svg";
import { BAKU_COATS, type BakuLook } from "@yume/protocol";
import { BAKU_EYES, WHITE } from "./palette.ts";
import coats from "../../../desktop/src/components/baku/coats.json";

const portraits = require("../../../desktop/public/bakus/portraits.webp") as number;
const marks = {
  moon: <Path d="M2.4 -5.2a5.4 5.4 0 1 0 3.1 8.2A6 6 0 0 1 2.4 -5.2z" />,
  star: <Path d="M0 -5.6c.7 2.9 1.9 4.2 5.2 5.1C1.9.6.7 1.9 0 5.2-.7 1.9-1.9.6-5.2-.5-1.9-1.4-.7-2.7 0-5.6z" />,
  wave: <Path d="M-6.4 1.4c1.7-3.4 4-3.4 5.3-.7 1.3 2.6 3.7 2.6 5.8-1.6" fill="none" strokeWidth={2.3} strokeLinecap="round" />,
  leaf: <Path d="M0 5.4C-4.6 2.6-4.4-2.6 0-5.8 4.4-2.6 4.6 2.6 0 5.4z" />,
  spots: <><Circle cx={-4} cy={1} r={1.7} /><Circle cy={-2.6} r={2} /><Circle cx={4} cy={1} r={1.5} /></>,
  none: null,
};

/** The same portrait strip, forehead coordinates and coat palette as the desktop. */
export function BakuFace({ look, size = 46, busy }: { look?: BakuLook; size?: number; busy: boolean }) {
  const { coat, mark } = look ?? { coat: "indigo", mark: "none" };
  const still = useReducedMotion();
  const lift = useSharedValue(0);
  useEffect(() => {
    lift.value = busy && !still ? withRepeat(withTiming(-2, { duration: 620 }), -1, true) : 0;
  }, [busy, still, lift]);
  const motion = useAnimatedStyle(() => ({ transform: [{ translateY: lift.value }] }));
  const color = coats[coat].mark;
  return (
    <Animated.View pointerEvents="none" style={[{ width: size, height: size, overflow: "hidden" }, motion]}>
      <Image source={portraits} contentFit="fill" style={{ width: size * BAKU_COATS.length, height: size, left: -size * BAKU_COATS.indexOf(coat) }} />
      <Svg width={size} height={size} viewBox="92 -86 1120 1120" style={StyleSheet.absoluteFill}>
        <G transform="translate(652 440) scale(18)" fill={color} stroke={color} strokeWidth={0}>{marks[mark]}</G>
        {[458, 854].map((x) => (
          <G key={x}>
            <Ellipse cx={x} cy={644} rx={45} ry={84} fill={BAKU_EYES.ink} stroke={coat === "ink" ? BAKU_EYES.outline : "none"} strokeWidth={9} />
            <Circle cx={x + 15} cy={604} r={15} fill={WHITE} />
          </G>
        ))}
      </Svg>
    </Animated.View>
  );
}
