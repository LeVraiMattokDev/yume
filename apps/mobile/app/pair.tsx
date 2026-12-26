import { useEffect, useRef, useState } from "react";
import { Linking, Platform, ScrollView, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { APP_SCHEME, DEVICE_NAME_MAX, parsePairLink, remoteOrigin } from "@yume/protocol";
import { t } from "../src/i18n/index.ts";
import { isCode, PairingError, pairWith } from "../src/lib/pairing.ts";
import { addComputer, errorText } from "../src/state/store.ts";
import { Button, Card, ErrorNote, Field, Header, success, Text, useOnce } from "../src/ui/kit.tsx";
import { RADIUS } from "../src/ui/palette.ts";
import { useColors } from "../src/ui/theme.tsx";

/** While developing, the daemon may be reached without HTTPS on the local network. */
const INSECURE = __DEV__;

interface Offer {
  url: string;
  code: string;
}

const platform = Platform.OS === "ios" ? ("ios" as const) : ("android" as const);
const deviceName = () => (Device.deviceName ?? Device.modelName ?? "Phone").slice(0, DEVICE_NAME_MAX);

/** Pairs with a computer: from its QR code, a link, or by hand. Nothing is sent before the address is confirmed. */
export default function Pair() {
  const c = useColors();
  const router = useRouter();
  const { bottom } = useSafeAreaInsets();
  // Opened by `yume://pair?url=...#pair=...`, from the camera app.
  const link = useLocalSearchParams<{ url?: string; "#"?: string }>();
  const [permission, askPermission] = useCameraPermissions();
  const [byHand, setByHand] = useState(false);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const once = useOnce();
  /** Last code seen that was not one: the camera reports it many times a second. */
  const wrong = useRef<string | null>(null);

  const { url: linked, "#": fragment } = link;
  useEffect(() => {
    if (!linked || !fragment) return;
    const found = parsePairLink(`${APP_SCHEME}://pair?url=${encodeURIComponent(linked)}#${fragment}`, INSECURE);
    if (found) setOffer(found);
    else setError(t.mobile.notACode);
  }, [linked, fragment]);

  const pair = (o: Offer) =>
    void once(async () => {
      setBusy(true);
      setError(null);
      try {
        await addComputer(await pairWith(o.url, o.code, { name: deviceName(), platform }));
        success();
        router.dismissTo("/");
      } catch (e) {
        setError(e instanceof PairingError ? t.mobile.errors[e.reason] : errorText(e));
        // A code only works once: the next one is read from the screen again.
        setOffer(null);
      } finally {
        setBusy(false);
      }
    });

  const onScan = (text: string) => {
    if (offer || busy || wrong.current === text) return;
    const found = parsePairLink(text, INSECURE);
    if (found) {
      wrong.current = null;
      setError(null);
      setOffer(found);
    } else {
      wrong.current = text;
      setError(t.mobile.notACode);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title={t.mobile.pair} />
      {offer ? (
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24, gap: 16 }}>
          <Text size="xl" font="display" accessibilityRole="header">
            {t.mobile.pairWithHost(new URL(offer.url).host)}
          </Text>
          <Text tone="inkSoft">{t.mobile.pairWarning}</Text>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
            <Button label={t.common.cancel} grow disabled={busy} onPress={() => setOffer(null)} />
            <Button label={busy ? t.mobile.pairing : t.mobile.pairNow} kind="main" grow busy={busy} onPress={() => pair(offer)} />
          </View>
        </ScrollView>
      ) : byHand ? (
        <ByHand busy={busy} error={error} onScan={() => setByHand(false)} onPair={pair} />
      ) : (
        <View style={{ flex: 1, padding: 16, paddingBottom: Math.max(bottom, 16), gap: 16 }}>
          <Text size="sm" tone="inkSoft">
            {t.mobile.pairWhere}
          </Text>
          <View style={{ flex: 1, borderRadius: RADIUS.panel, overflow: "hidden", backgroundColor: c.night, justifyContent: "center" }}>
            {permission?.granted ? (
              <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => onScan(data)} accessibilityLabel={t.mobile.scan} />
            ) : (
              permission && (
                <View style={{ alignItems: "center", gap: 16, padding: 24 }}>
                  <Text color={c.nightInk} style={{ textAlign: "center" }}>
                    {t.mobile.cameraOff}
                  </Text>
                  <Button label={permission.canAskAgain ? t.mobile.allowCamera : t.mobile.openSettings} icon="camera" wide onPress={() => void (permission.canAskAgain ? askPermission() : Linking.openSettings())} />
                </View>
              )
            )}
          </View>
          {error && <ErrorNote text={error} />}
          <Button label={t.mobile.typeIt} kind="plain" onPress={() => setByHand(true)} />
        </View>
      )}
    </View>
  );
}

function ByHand({ busy, error, onScan, onPair }: { busy: boolean; error: string | null; onScan: () => void; onPair: (offer: Offer) => void }) {
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [leftAddress, setLeftAddress] = useState(false);
  const url = remoteOrigin(address, INSECURE);
  const bad = leftAddress && address.trim() !== "" && !url;
  const submit = () => {
    if (url && isCode(code)) onPair({ url, code });
  };
  return (
    <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" bottomOffset={24} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Text size="sm" tone="inkSoft">
        {t.mobile.pairWhere}
      </Text>
      <Card title={t.mobile.address}>
        <Field value={address} onChangeText={setAddress} onBlur={() => setLeftAddress(true)} placeholder={t.mobile.addressHint} autoCapitalize="none" autoCorrect={false} keyboardType="url" accessibilityLabel={t.mobile.address} style={{ borderWidth: 0 }} />
      </Card>
      {bad && (
        <Text size="xs" tone="emberInk">
          {t.mobile.badAddress}
        </Text>
      )}
      <Card title={t.mobile.code}>
        <Field value={code} onChangeText={setCode} mono placeholder="ABCD-2345" autoCapitalize="characters" autoCorrect={false} autoComplete="off" maxLength={12} accessibilityLabel={t.mobile.code} onSubmitEditing={submit} style={{ borderWidth: 0, fontSize: 20, letterSpacing: 2 }} />
      </Card>
      {error && <ErrorNote text={error} />}
      <Button label={busy ? t.mobile.pairing : t.mobile.pairNow} kind="main" wide busy={busy} disabled={!url || !isCode(code)} onPress={submit} style={{ minHeight: 50 }} />
      <Button label={t.mobile.scan} icon="camera" kind="plain" onPress={onScan} />
    </KeyboardAwareScrollView>
  );
}
