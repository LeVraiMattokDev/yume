import { Pressable, ScrollView, Switch, View } from "react-native";
import Constants from "expo-constants";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../src/i18n/index.ts";
import { openSystemSettings } from "../src/lib/notifications.ts";
import type { Computer } from "../src/lib/pairing.ts";
import { forgetComputer, setNotify, setTheme, switchComputer, useApp } from "../src/state/store.ts";
import { ask, Button, Card, Header, IconButton, Row, tap, Text } from "../src/ui/kit.tsx";
import { Icon } from "../src/ui/Icon.tsx";
import { RADIUS, SKIES } from "../src/ui/palette.ts";
import { paintingOf } from "../src/ui/Sky.tsx";
import { useColors } from "../src/ui/theme.tsx";

export default function Settings() {
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      <Header title={t.settings.title} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottom + 32, gap: 24 }}>
        <Computers />
        <Notifications />
        <Theme />
        <About />
        <Text size="xs" tone="inkMute" style={{ textAlign: "center" }}>
          {`Yume ${Constants.expoConfig?.version ?? ""}`}
        </Text>
      </ScrollView>
    </View>
  );
}

function Computers() {
  const router = useRouter();
  const computers = useApp((s) => s.computers);
  const current = useApp((s) => s.computerId);
  const connection = useApp((s) => s.connection);

  const hintOf = (computer: Computer) => {
    if (computer.id !== current) return undefined;
    if (connection.state === "paused") return t.mobile.status.connecting;
    if (connection.state !== "open") return t.mobile.status[connection.state];
    const kind = computer.addresses.find((a) => a.url === connection.url)?.kind;
    return `${t.connection.connected} · ${kind ? t.mobile.via[kind] : new URL(connection.url).host}`;
  };
  const forget = ({ id, name }: Computer) =>
    ask(t.mobile.forgetTitle(name), t.mobile.forgetNote, t.mobile.forget, () => void forgetComputer(id), true);

  return (
    <View style={{ gap: 10 }}>
      <Card title={t.mobile.computers}>
        {computers.map((computer) => (
          <Row
            key={computer.id}
            icon="screen"
            title={computer.name}
            hint={hintOf(computer)}
            selected={computer.id === current}
            onPress={() => {
              tap();
              if (computer.id !== current) void switchComputer(computer.id);
              router.dismissTo("/");
            }}
            right={<IconButton icon="trash" size={18} label={`${t.mobile.forget}: ${computer.name}`} onPress={() => forget(computer)} />}
          />
        ))}
      </Card>
      <Button label={t.mobile.addComputer} icon="plus" wide onPress={() => router.push("/pair")} />
    </View>
  );
}

function Notifications() {
  const c = useColors();
  const notify = useApp((s) => s.notify);
  const push = useApp((s) => s.push);
  const line = (key: "approvals" | "finished", title: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 }}>
      <Text style={{ flex: 1 }}>{title}</Text>
      <Switch value={push !== "missing" && notify[key]} onValueChange={(on) => setNotify({ ...notify, [key]: on })} disabled={push === "missing"} accessibilityLabel={title} trackColor={{ true: c.sky, false: c.cloudShade }} thumbColor="#ffffff" />
    </View>
  );
  return (
    <View style={{ gap: 10 }}>
      <Card title={t.mobile.notifications} note={push === "local" ? t.mobile.notifyLocal : push === "missing" ? t.mobile.notifyMissing : push === "blocked" ? t.mobile.notifyBlocked : t.mobile.notifyNote}>
        {line("approvals", t.mobile.notifyApprovals)}
        {line("finished", t.mobile.notifyFinished)}
      </Card>
      {push === "blocked" && <Button label={t.mobile.openSettings} wide onPress={openSystemSettings} />}
    </View>
  );
}

function About() {
  const c = useColors();
  const router = useRouter();
  return (
    <Card title={t.settings.about}>
      <Row icon="agents" title={t.settings.contributors} right={<Icon name="right" color={c.inkMute} />} onPress={() => router.push("/contributors")} />
    </Card>
  );
}

function Theme() {
  const c = useColors();
  const theme = useApp((s) => s.theme);
  return (
    <Card title={t.themes.sky}>
      <Row title={t.settings.auto} hint={`${t.themes.day}, ${t.themes.dusk}`} selected={theme === "auto"} onPress={() => setTheme("auto")} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 14, paddingTop: 6 }}>
        {SKIES.map((sky) => (
          <Pressable key={sky} accessibilityRole="button" accessibilityState={{ selected: theme === sky }} accessibilityLabel={t.themes[sky]} onPress={() => setTheme(sky)} style={{ alignItems: "center", gap: 6 }}>
            <View style={{ padding: 3, borderRadius: RADIUS.control + 3, borderWidth: 2, borderColor: theme === sky ? c.skyInk : "transparent" }}>
              <Image source={paintingOf(sky)} style={{ width: 84, height: 60, borderRadius: RADIUS.control }} contentFit="cover" />
            </View>
            <Text size="xs" tone={theme === sky ? "ink" : "inkMute"}>
              {t.themes[sky]}
            </Text>
          </Pressable>
        ))}
      </View>
    </Card>
  );
}
