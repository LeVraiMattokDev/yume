import { Pressable } from "react-native";
import { useRouter } from "expo-router";
import { t } from "../i18n/index.ts";
import { retryConnection, useApp } from "../state/store.ts";
import { Text } from "./kit.tsx";
import { alpha } from "./palette.ts";
import { useColors } from "./theme.tsx";

/** Says when the computer is not there, and what a tap does about it. Nothing while all is well. */
export function ConnectionBar() {
  const c = useColors();
  const router = useRouter();
  const { state } = useApp((s) => s.connection);
  if (state === "open" || state === "paused") return null;
  const lost = state === "refused";
  const action = lost ? t.mobile.pairAgain : state === "waiting" ? t.common.retry : null;
  return (
    <Pressable
      accessibilityRole={action ? "button" : "text"}
      accessibilityLiveRegion="polite"
      disabled={!action}
      onPress={() => (lost ? router.push("/pair") : retryConnection())}
      style={{ flexDirection: "row", justifyContent: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: alpha(c.glow, 0.22) }}
    >
      <Text size="xs">{t.mobile.status[state]}</Text>
      {action && (
        <Text size="xs" font="bold" tone="skyInk">
          {action}
        </Text>
      )}
    </Pressable>
  );
}
