import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Appearance, useColorScheme } from "react-native";
import { useApp } from "../state/store.ts";
import { PALETTES, type Colors, type Sky } from "./palette.ts";

interface Look {
  sky: Sky;
  dark: boolean;
  c: Colors;
}

const LookContext = createContext<Look>({ sky: "day", dark: false, c: PALETTES.day });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useApp((s) => s.theme);
  const system = useColorScheme();
  const sky: Sky = theme === "auto" ? (system === "dark" ? "dusk" : "day") : theme;
  const look = useMemo(() => ({ sky, dark: sky === "dusk", c: PALETTES[sky] }), [sky]);
  // What the system draws for the app follows: its dialogs, its menus, the keyboard on iOS.
  useEffect(() => {
    if (typeof Appearance.setColorScheme === "function") Appearance.setColorScheme(theme === "auto" ? "auto" : theme === "dusk" ? "dark" : "light");
  }, [theme]);
  return <LookContext.Provider value={look}>{children}</LookContext.Provider>;
}

export const useLook = () => useContext(LookContext);
export const useColors = () => useContext(LookContext).c;
