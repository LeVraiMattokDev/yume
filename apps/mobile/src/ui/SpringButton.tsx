import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";

const Control = Animated.createAnimatedComponent(Pressable);

/** Compress under the finger and settle back with a short spring, including on cancelled taps. */
export function SpringButton({ style, onPressIn, onPressOut, ...props }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle> }) {
  const still = useReducedMotion();
  const pressure = useSharedValue(0);
  const motion = useAnimatedStyle(() => ({
    transform: [{ scaleX: 1 - pressure.value * 0.045 }, { scaleY: 1 - pressure.value * 0.085 }],
  }));
  return (
    <Control
      {...props}
      style={[style, motion]}
      onPressIn={(e) => {
        if (!still) pressure.value = withTiming(1, { duration: 80 });
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        pressure.value = still ? 0 : withSpring(0, { damping: 12, stiffness: 350, mass: 0.65 });
        onPressOut?.(e);
      }}
    />
  );
}
