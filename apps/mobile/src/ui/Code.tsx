import { memo, useMemo, useState } from "react";
import { Pressable, ScrollView, Text as NativeText, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { t } from "../i18n/index.ts";
import { codeSpans, type Span, type Tone } from "../lib/highlight.ts";
import { Icon } from "./Icon.tsx";
import { success, Text, textStyle } from "./kit.tsx";
import { RADIUS, type Colors } from "./palette.ts";
import { useColors } from "./theme.tsx";

export function toneColor(tone: Tone, c: Colors): string {
  if (tone === "keyword") return c.skyInk;
  if (tone === "string") return c.leafInk;
  if (tone === "number") return c.emberInk;
  if (tone === "comment") return c.inkMute;
  return tone === "name" ? c.inkSoft : c.ink;
}

export const Spans = ({ spans, c }: { spans: Span[]; c: Colors }) =>
  spans.map((s, i) => (
    <NativeText key={i} style={{ color: toneColor(s.tone, c) }}>
      {s.text}
    </NativeText>
  ));

/** A word that changes for a moment once the text is copied. */
export function CopyButton({ text, label = t.common.copy }: { text: string; label?: string }) {
  const c = useColors();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await Clipboard.setStringAsync(text);
    success();
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => void copy()} hitSlop={10} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 4, opacity: pressed ? 0.5 : 1 })}>
      <Icon name={copied ? "check" : "copy"} size={16} color={copied ? c.leafInk : c.inkMute} />
      {copied && (
        <Text size="2xs" tone="leafInk">
          {t.common.copied}
        </Text>
      )}
    </Pressable>
  );
}

/** A block of code of a reply: its lines never wrap, they slide. */
export const CodeBlock = memo(function CodeBlock({ code, language, live }: { code: string; language?: string; /** Still being written: colored once it is whole. */ live?: boolean }) {
  const c = useColors();
  const spans = useMemo(() => (live ? [{ text: code, tone: null }] : codeSpans(language, code)), [code, language, live]);
  return (
    <View style={{ borderRadius: RADIUS.control, borderWidth: 1, borderColor: c.cloudShade, backgroundColor: c.cloudWarm, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingTop: 8 }}>
        <Text size="2xs" tone="inkMute">
          {language ?? ""}
        </Text>
        <CopyButton text={code} label={t.message.copyCode} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 4, paddingBottom: 12 }}>
        <NativeText selectable maxFontSizeMultiplier={1.4} style={[textStyle("xs", "mono"), { color: c.ink }]}>
          <Spans spans={spans} c={c} />
        </NativeText>
      </ScrollView>
    </View>
  );
});

/** What a command printed, or the command itself, on the night sky. */
export function Printed({ text, lines = 24 }: { text: string; lines?: number }) {
  const c = useColors();
  const [all, setAll] = useState(false);
  const shown = useMemo(() => {
    const list = text.replace(/\s+$/, "").split("\n");
    return all || list.length <= lines ? null : list.slice(-lines).join("\n");
  }, [text, all, lines]);
  return (
    <View style={{ borderRadius: RADIUS.control, backgroundColor: c.night, padding: 12, gap: 8 }}>
      {shown !== null && (
        <Pressable accessibilityRole="button" onPress={() => setAll(true)} hitSlop={8}>
          <Text size="2xs" color={c.nightMute}>
            {t.thread.more}
          </Text>
        </Pressable>
      )}
      <NativeText selectable maxFontSizeMultiplier={1.4} style={[textStyle("2xs", "mono"), { color: c.nightInk }]}>
        {shown ?? text.replace(/\s+$/, "")}
      </NativeText>
    </View>
  );
}
