import { SpringButton } from "./SpringButton.tsx";
import { Glass, GlassPanel, useGlass } from "./Glass.tsx";
import { useRef, type ReactNode } from "react";
import { ActivityIndicator, Alert, Pressable, Text as NativeText, TextInput, View, type PressableProps, type StyleProp, type TextInputProps, type TextProps, type ViewProps, type ViewStyle } from "react-native";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n/index.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { alpha, RADIUS, WHITE, type Colors } from "./palette.ts";
import { useColors } from "./theme.tsx";

/** One file per weight: Android does not make up the others from a bundled font. */
export const FONT = { regular: "Onest_400Regular", medium: "Onest_500Medium", bold: "Onest_600SemiBold", mono: "GeistMono_400Regular", monoMedium: "GeistMono_500Medium", display: "Fraunces_600SemiBold" } as const;

/** Sizes of the desktop scale with their line height, one step up for reading on a phone. */
const SIZES = { "2xs": [12, 17], xs: [13, 19], sm: [14, 21], md: [15.5, 24], base: [16, 24], lg: [19, 26], xl: [24, 31], "2xl": [30, 37] } as const;
export type Size = keyof typeof SIZES;

export const textStyle = (size: Size, font: keyof typeof FONT = "regular") => ({ fontFamily: FONT[font], fontSize: SIZES[size][0], lineHeight: SIZES[size][1] });

export function Text({ size = "base", font, tone = "ink", color, style, ...rest }: TextProps & { size?: Size; font?: keyof typeof FONT; tone?: keyof Colors; color?: string }) {
  const c = useColors();
  return <NativeText maxFontSizeMultiplier={1.6} {...rest} style={[textStyle(size, font), { color: color ?? c[tone] }, style]} />;
}

/** A light tap under the finger, for what does something at once. */
export const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
export const success = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

type ButtonKind = "main" | "soft" | "plain" | "danger";

export function Button({ label, icon, kind = "soft", busy, disabled, grow, style, onPress, ...rest }: Omit<PressableProps, "children" | "style"> & { label: string; icon?: IconName; kind?: ButtonKind; busy?: boolean; grow?: boolean; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const ink = kind === "main" ? WHITE : kind === "danger" ? c.emberInk : c.ink;
  const glass = useGlass();
  const paper = { main: c.sky, soft: c.cloudWarm, plain: "transparent", danger: alpha(c.ember, 0.1) }[kind];
  return (
    <SpringButton
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || busy), busy }}
      disabled={disabled || busy}
      onPress={onPress}
      {...rest}
      style={[
        { minHeight: 44, paddingHorizontal: 16, borderRadius: RADIUS.control, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: glass ? "transparent" : paper, opacity: disabled ? 0.45 : 1 },
        !glass && kind === "soft" && { borderWidth: 1, borderColor: c.cloudShade },
        { alignSelf: "center", maxWidth: "100%", flexShrink: grow ? 1 : 0 },
        style,
      ]}
    >
      {kind !== "plain" && <Glass interactive radius={RADIUS.control} tint={kind === "main" ? c.sky : kind === "danger" ? paper : undefined} />}
      {busy ? <ActivityIndicator size="small" color={ink} /> : icon && <Icon name={icon} size={18} color={ink} />}
      <Text size="sm" font="medium" color={ink} numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </Text>
    </SpringButton>
  );
}

export function IconButton({ icon, label, color, size = 22, style, disabled, ...rest }: Omit<PressableProps, "children" | "style"> & { icon: IconName; label: string; color?: string; size?: number; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <SpringButton
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      {...rest}
      style={[{ width: 44, height: 44, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.4 : 1 }, style]}
    >
      <Glass interactive radius={size} night={color === WHITE || color === c.nightMute} />
      <Icon name={icon} size={size} color={color ?? c.inkSoft} />
    </SpringButton>
  );
}

/** A question of the system before something is done. "Back" on Android says no. */
export const ask = (question: string, note: string | undefined, label: string, onYes: () => void, destructive = false) =>
  Alert.alert(question, note, [{ text: t.common.cancel, style: "cancel" }, { text: label, style: destructive ? "destructive" : "default", onPress: onYes }], { cancelable: true });

/** A line of a list or of a menu. */
export function Row({ icon, left, title, hint, right, selected, danger, disabled, onPress, onLongPress }: { icon?: IconName; /** Instead of an icon. */ left?: ReactNode; title: string; hint?: string | null; right?: ReactNode; selected?: boolean; danger?: boolean; disabled?: boolean; onPress?: () => void; onLongPress?: () => void }) {
  const c = useColors();
  const ink = danger ? c.emberInk : c.ink;
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityState={{ selected, disabled }}
      disabled={disabled || !onPress}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => ({ minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: pressed || selected ? c.cloudLine : "transparent", opacity: disabled ? 0.45 : 1 })}
    >
      {left ?? (icon && <Icon name={icon} color={danger ? c.emberInk : c.inkMute} />)}
      <View style={{ flex: 1 }}>
        <Text font={selected ? "medium" : "regular"} color={ink} numberOfLines={2}>
          {title}
        </Text>
        {hint ? (
          <Text size="xs" tone="inkMute">
            {hint}
          </Text>
        ) : null}
      </View>
      {right ?? (selected ? <Icon name="check" color={c.skyInk} /> : null)}
    </Pressable>
  );
}

/** Lines that belong together, on their own sheet of paper. */
export function Card({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  const c = useColors();
  const glass = useGlass();
  return (
    <View style={{ gap: 8 }}>
      {title && (
        <Text size="xs" font="medium" tone="inkMute" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
          {title}
        </Text>
      )}
      <GlassPanel radius={RADIUS.bubble} fallback={c.cloudWarm} style={{ borderRadius: RADIUS.bubble, overflow: "hidden", borderColor: c.cloudShade, borderWidth: glass ? 0 : 1 }}>
        {children}
      </GlassPanel>
      {note && (
        <Text size="xs" tone="inkMute" style={{ paddingHorizontal: 4 }}>
          {note}
        </Text>
      )}
    </View>
  );
}

/** One choice among a few, on one line. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; accessibilityLabel?: string }[]; onChange: (value: T) => void }) {
  const c = useColors();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", padding: 3, borderRadius: RADIUS.control, backgroundColor: c.cloudLine }}>
      {options.map((option) => {
        const checked = option.id === value;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            accessibilityState={{ checked }}
            hitSlop={{ top: 2, bottom: 2 }}
            onPress={() => {
              if (checked) return;
              tap();
              onChange(option.id);
            }}
            style={{ flexGrow: 1, flexShrink: 1, minWidth: 44, minHeight: 40, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.control - 3, backgroundColor: checked ? c.cloudWarm : "transparent" }}
          >
            <Text size="xs" font="medium" tone={checked ? "ink" : "inkMute"} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ style, mono, grow, ...rest }: TextInputProps & { mono?: boolean; grow?: boolean }) {
  const c = useColors();
  const glass = useGlass();
  return (
    <View style={[{ borderRadius: RADIUS.control, overflow: "hidden" }, grow ? { flex: 1 } : undefined]}>
      <Glass radius={RADIUS.control} />
      <TextInput
        placeholderTextColor={c.inkMute}
        selectionColor={c.skyInk}
        maxFontSizeMultiplier={1.6}
        {...rest}
        style={[{ minHeight: 48, borderRadius: RADIUS.control, borderWidth: glass ? 0 : 1, backgroundColor: glass ? "transparent" : c.cloudWarm, borderColor: c.cloudShade, paddingHorizontal: 14, paddingVertical: 10, color: c.ink, fontFamily: mono ? FONT.mono : FONT.regular, fontSize: 16 }, style]}
      />
    </View>
  );
}

/** Top of a screen opened from another one. */
export function Header({ title, hint, leading, right, onTitle, onBack, night }: { title: string; hint?: string | null; leading?: ReactNode; right?: ReactNode; onTitle?: () => void; /** Instead of the screen before. */ onBack?: () => void; night?: boolean }) {
  const c = useColors();
  const { top } = useSafeAreaInsets();
  const goBack = useGoBack();
  const glass = useGlass();
  return (
    <View style={{ paddingTop: top, paddingHorizontal: glass ? 8 : 0, paddingBottom: glass ? 6 : 0, backgroundColor: night ? c.nightDeep : c.cloud, borderBottomWidth: glass ? 0 : 1, borderBottomColor: night ? c.night : c.cloudLine }}>
      <GlassPanel radius={RADIUS.panel} night={night} style={{ minHeight: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 4, paddingVertical: 4, gap: glass ? 8 : 0 }}>
        <IconButton icon="back" label={t.phone.back} onPress={onBack ?? goBack} color={night ? c.nightMute : undefined} size={26} />
        {leading}
        <Pressable onPress={onTitle} disabled={!onTitle} style={{ flex: 1, paddingVertical: 6 }}>
          <Text font="bold" numberOfLines={2} color={night ? c.nightInk : c.ink} accessibilityRole="header">
            {title}
          </Text>
          {hint ? (
            <Text size="2xs" numberOfLines={1} ellipsizeMode="middle" color={night ? c.nightMute : c.inkMute}>
              {hint}
            </Text>
          ) : null}
        </Pressable>
        {right}
      </GlassPanel>
    </View>
  );
}

/** Back, or the list of threads when a notification opened this screen first. */
export function useGoBack() {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace("/"));
}

/** Nothing to show: why, and what to do about it. */
export function Empty({ icon, title, hint, children, style, onLayout }: Pick<ViewProps, "style" | "onLayout"> & { icon: IconName; title: string; hint?: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <View onLayout={onLayout} style={[{ alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 32, paddingVertical: 48 }, style]}>
      <View style={{ width: 64, height: 64, borderRadius: RADIUS.full, backgroundColor: c.cloudLine, alignItems: "center", justifyContent: "center", marginBottom: 8 }}>
        <Icon name={icon} size={28} color={c.skyInk} />
      </View>
      <Text font="medium" style={{ textAlign: "center" }}>
        {title}
      </Text>
      {hint && (
        <Text size="sm" tone="inkMute" style={{ textAlign: "center" }}>
          {hint}
        </Text>
      )}
      {children}
    </View>
  );
}

/** A failure, said where it happened. */
export function ErrorNote({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const c = useColors();
  return (
    <View accessibilityRole="alert" style={{ borderRadius: RADIUS.control, backgroundColor: alpha(c.ember, 0.1), padding: 12, gap: 8 }}>
      <Text size="sm" tone="emberInk" selectable>
        {text}
      </Text>
      {onRetry && <Button label={t.common.retry} icon="refresh" onPress={onRetry} style={{ alignSelf: "flex-start" }} />}
    </View>
  );
}

/** Runs one action at a time: a second tap while the first is under way does nothing. */
export function useOnce() {
  const busy = useRef(false);
  return async (action: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
    } finally {
      busy.current = false;
    }
  };
}
