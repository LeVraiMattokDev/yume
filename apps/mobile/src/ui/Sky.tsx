import { View } from "react-native";
import { Image } from "expo-image";
import { StyleSheet } from "react-native";
import type { Sky as SkyName } from "./palette.ts";
import { alpha } from "./palette.ts";
import { useLook } from "./theme.tsx";

/** The paintings of the desktop app. */
const PAINTINGS: Record<SkyName, number> = {
  day: require("../../../desktop/public/skies/day.jpg") as number,
  sunrise: require("../../../desktop/public/skies/sunrise.jpg") as number,
  sunset: require("../../../desktop/public/skies/sunset.jpg") as number,
  dusk: require("../../../desktop/public/skies/dusk.jpg") as number,
  mist: require("../../../desktop/public/skies/mist.jpg") as number,
};

export const paintingOf = (sky: SkyName) => PAINTINGS[sky];

/** The painted sky behind a screen, deepened a little so that white text stays readable on the clouds. */
export function SkyBackground({ shade = 0.35 }: { shade?: number }) {
  const { sky, c } = useLook();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.sky }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={PAINTINGS[sky]} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="bottom" transition={300} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: alpha(c.skyZenith, shade) }]} />
    </View>
  );
}

export function Moon({ size = 40 }: { size?: number }) {
  return <Image source={require("../../../desktop/public/icons/icon-512.png") as number} style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
