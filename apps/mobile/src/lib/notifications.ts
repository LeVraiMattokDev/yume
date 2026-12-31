import { useEffect, useRef } from "react";
import { AppState, Linking, Platform } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { locale, t } from "../i18n/index.ts";
import { call, followNotification, getState, onDaemonEvent, set, useApp } from "../state/store.ts";
import { localAlert } from "./local-alert.ts";

/** Given by whoever builds the app (see `app.config.ts`): without it there is nobody to send notifications. */
const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;

/** - missing: this build, or this phone (a simulator), has none; - blocked: turned off in the system settings. */
export type PushState = "on" | "local" | "missing" | "blocked";

// With the app open, the computer in use sends nothing: what comes is from another one.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

async function tokenOf(ask: boolean): Promise<{ state: PushState; token: string | null }> {
  // Nothing to ask the user for.
  if (!projectId && Platform.OS !== "ios") return { state: "missing", token: null };
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("approvals", { name: t.mobile.channelApprovals, importance: Notifications.AndroidImportance.HIGH });
    await Notifications.setNotificationChannelAsync("replies", { name: t.mobile.channelReplies, importance: Notifications.AndroidImportance.DEFAULT });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain && ask) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return { state: "blocked", token: null };
  if (!projectId) return { state: "local", token: null };
  try {
    return { state: "on", token: (await Notifications.getExpoPushTokenAsync({ projectId })).data };
  } catch {
    return { state: Platform.OS === "ios" ? "local" : "missing", token: null };
  }
}

/** Tells the computer in use where to send what this phone wants to know. */
async function register(ask: boolean) {
  const { notify } = getState();
  const wanted = notify.approvals || notify.finished;
  const { state, token } = await tokenOf(ask && wanted);
  set({ push: state });
  await call("devices.push", { token: wanted ? token : null, locale, ...notify });
}

/** Registers on each connection, and opens the thread of a notification that is tapped. */
export function useNotifications() {
  const router = useRouter();
  const connected = useApp((s) => s.connection.state === "open");
  const notify = useApp((s) => s.notify);
  const ready = useApp((s) => s.ready);
  const response = Notifications.useLastNotificationResponse();
  const opened = useRef<string | null>(null);
  const cancelOpening = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => cancelOpening.current?.(), []);

  useEffect(() => {
    if (!connected) return;
    const scoped = new Set<string>();
    return onDaemonEvent((event) => {
      const state = getState();
      if (state.push !== "local" || AppState.currentState !== "active") return;
      const alert = localAlert(event, state, scoped);
      if (!alert) return;
      const thread = state.threads.find((item) => item.id === alert.threadId);
      void Notifications.scheduleNotificationAsync({
        trigger: null,
        content: {
          title: t.notify[alert.kind],
          body: thread?.title ?? "Yume",
          data: { threadId: alert.threadId, computerId: state.computerId },
        },
      }).catch(() => {});
    });
  }, [connected]);

  useEffect(() => {
    if (!connected) return;
    void register(true).catch(() => {});
    // Back from the system settings, where they may have been allowed.
    const back = AppState.addEventListener("change", (now) => now === "active" && void register(false).catch(() => {}));
    return () => back.remove();
  }, [connected, notify]);

  useEffect(() => {
    const id = response?.notification.request.identifier;
    const { threadId, computerId } = response?.notification.request.content.data ?? {};
    if (!ready || !id || opened.current === id) return;
    opened.current = id;
    Notifications.clearLastNotificationResponse();
    cancelOpening.current?.();
    cancelOpening.current = followNotification(computerId, threadId, () => router.dismissTo("/"), (id) => router.navigate({ pathname: "/thread/[id]", params: { id } }));
  }, [ready, response, router]);
}

export const openSystemSettings = () => void Linking.openSettings().catch(() => {});
