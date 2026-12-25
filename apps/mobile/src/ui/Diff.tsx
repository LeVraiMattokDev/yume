import { memo, useMemo } from "react";
import { ScrollView, Text as NativeText, View } from "react-native";
import { diffPath, hunkRange, markWordChanges, parseUnifiedDiff, splitFiles, type DiffLine } from "@yume/desktop/src/lib/diff.ts";
import { t } from "../i18n/index.ts";
import { Text, textStyle } from "./kit.tsx";
import { alpha, RADIUS, type Colors } from "./palette.ts";
import { useColors } from "./theme.tsx";

/** Lines drawn at once: a phone has no use for more. */
const MAX_LINES = 1500;

function Words({ line, c }: { line: DiffLine; c: Colors }) {
  const { text, words, kind, from: before } = line;
  if (before) return t.git.renamedFrom(before);
  if (!words?.length) return text || " ";
  const mark = alpha(kind === "add" ? c.leaf : c.ember, 0.28);
  const parts = [];
  let at = 0;
  for (const [from, to] of words) {
    if (from > at) parts.push(text.slice(at, from));
    parts.push(
      <NativeText key={from} style={{ backgroundColor: mark }}>
        {text.slice(from, to)}
      </NativeText>,
    );
    at = to;
  }
  parts.push(text.slice(at));
  return parts;
}

/** The changes to one file, whole width: a line that is too long slides with the others. */
const FileDiff = memo(function FileDiff({ diff, name, truncated }: { diff: string; name?: boolean; truncated?: boolean }) {
  const c = useColors();
  const all = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const lines = useMemo(() => markWordChanges(all.slice(0, MAX_LINES)), [all]);
  const digits = String(Math.max(1, ...lines.map((l) => l.new ?? l.old ?? 0))).length;
  const path = name ? diffPath(diff) : null;
  return (
    <View style={{ backgroundColor: c.cloudWarm }}>
      {path && (
        <Text size="2xs" font="mono" tone="inkMute" numberOfLines={1} ellipsizeMode="head" style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
          {path}
        </Text>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ minWidth: "100%" }}>
        <View style={{ minWidth: "100%", paddingBottom: 6 }}>
          {lines.map((line, i) => {
            if (line.kind === "hunk") {
              const [from, to] = hunkRange(line.hunk!);
              return (
                <Text key={i} size="2xs" tone="inkMute" style={{ paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.cloudLine }}>
                  {from === to ? t.git.line(from) : t.git.lines(from, to)}
                  {line.text ? `  ${line.text}` : ""}
                </Text>
              );
            }
            const wash = line.kind === "add" ? alpha(c.leaf, 0.13) : line.kind === "del" ? alpha(c.ember, 0.1) : undefined;
            return (
              <View key={i} style={{ flexDirection: "row", backgroundColor: wash }}>
                <NativeText maxFontSizeMultiplier={1.4} style={[textStyle("2xs", "mono"), { color: c.inkMute, width: digits * 7.4 + 18, textAlign: "right", paddingRight: 8 }]}>
                  {line.new ?? line.old ?? ""}
                </NativeText>
                <NativeText maxFontSizeMultiplier={1.4} style={[textStyle("2xs", "mono"), { color: line.kind === "add" ? c.leafInk : c.emberInk, width: 14 }]}>
                  {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                </NativeText>
                <NativeText selectable maxFontSizeMultiplier={1.4} style={[textStyle("2xs", "mono"), { color: line.kind === "meta" ? c.inkMute : c.ink, paddingRight: 14 }]}>
                  <Words line={line} c={c} />
                </NativeText>
              </View>
            );
          })}
        </View>
      </ScrollView>
      {(truncated || all.length > MAX_LINES) && (
        <Text size="xs" tone="inkMute" style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
          {t.git.diffTruncated}
        </Text>
      )}
    </View>
  );
});

/** `truncated`: the daemon gave the start of it only. */
export function Diff({ diff, framed, truncated }: { diff: string; framed?: boolean; truncated?: boolean }) {
  const c = useColors();
  const files = useMemo(() => splitFiles(diff), [diff]);
  return (
    <View style={framed ? { borderRadius: RADIUS.control, borderWidth: 1, borderColor: c.cloudShade, overflow: "hidden" } : undefined}>
      {files.map((file, i) => (
        <FileDiff key={i} diff={file} name={framed} truncated={truncated} />
      ))}
    </View>
  );
}
