import { useEffect } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { useFonts } from "expo-font";
import { Stack, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces/600SemiBold";
import { GeistMono_400Regular } from "@expo-google-fonts/geist-mono/400Regular";
import { GeistMono_500Medium } from "@expo-google-fonts/geist-mono/500Medium";
import { Onest_400Regular } from "@expo-google-fonts/onest/400Regular";
import { Onest_500Medium } from "@expo-google-fonts/onest/500Medium";
import { Onest_600SemiBold } from "@expo-google-fonts/onest/600SemiBold";
import { useNotifications } from "../src/lib/notifications.ts";
import { boot, useApp } from "../src/state/store.ts";
import { ThemeProvider, useLook } from "../src/ui/theme.tsx";
import { GlassProvider } from "../src/ui/Glass.tsx";

void SplashScreen.preventAutoHideAsync();
void boot();

/** A notification opens a thread over the list, which "back" leads to. */
export const unstable_settings = { anchor: "index" };

export default function Root() {
  const [fonts, failed] = useFonts({ Fraunces_600SemiBold, GeistMono_400Regular, GeistMono_500Medium, Onest_400Regular, Onest_500Medium, Onest_600SemiBold });
  const ready = useApp((s) => s.ready) && (fonts || failed !== null);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <ThemeProvider>
          <GlassProvider>
            <Screens />
          </GlassProvider>
        </ThemeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

function NativeNotifications() {
  useNotifications();
  return null;
}

function Screens() {
  const { c, dark } = useLook();
  const path = usePathname();
  // The list and the welcome sit on the painted sky; the terminal is always night.
  const onSky = path === "/" || path.endsWith("/terminal");
  useEffect(() => {
    // Seen between two screens and behind the keyboard.
    void SystemUI.setBackgroundColorAsync(c.cloud);
  }, [c.cloud]);
  const sheet = { presentation: "formSheet", sheetGrabberVisible: true, sheetCornerRadius: 28, contentStyle: { backgroundColor: c.cloud } } as const;
  return (
    <>
      <StatusBar style={dark || onSky ? "light" : "dark"} />
      {Platform.OS !== "web" && <NativeNotifications />}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.cloud } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="choose" options={{ ...sheet, sheetAllowedDetents: [0.6, 0.95] }} />
        <Stack.Screen name="thread/[id]/menu" options={{ ...sheet, sheetAllowedDetents: [0.6, 0.95] }} />
      </Stack>
    </>
  );
}
