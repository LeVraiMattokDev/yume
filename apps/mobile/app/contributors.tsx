import { ScrollView, View } from "react-native";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CONTRIBUTORS } from "@yume/desktop/src/lib/contributors.ts";
import { t } from "../src/i18n/index.ts";
import { Card, Header, Row } from "../src/ui/kit.tsx";
import { RADIUS } from "../src/ui/palette.ts";
import { useColors } from "../src/ui/theme.tsx";

/** Who made Yume: the list of the desktop app. The pictures come from GitHub, so a new name needs nothing here. */
export default function Contributors() {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      <Header title={t.contributors.title} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottom + 32 }}>
        <Card>
          {CONTRIBUTORS.map(({ login, role }) => (
            <Row
              key={login}
              left={<Image source={`https://github.com/${login}.png?size=160`} style={{ width: 36, height: 36, borderRadius: RADIUS.full, backgroundColor: c.cloudLine }} />}
              title={login}
              hint={t.contributors[role]}
              onPress={() => void WebBrowser.openBrowserAsync(`https://github.com/${login}`).catch(() => {})}
            />
          ))}
        </Card>
      </ScrollView>
    </View>
  );
}
