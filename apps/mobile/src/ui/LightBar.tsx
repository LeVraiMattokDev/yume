import { useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";

/** White words in the status bar, over a sky or a terminal. Only while the screen is in front: those under it stay mounted. */
export const LightBar = () => (useIsFocused() ? <StatusBar style="light" /> : null);
