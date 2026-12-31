import { useState } from "react";
import { View, type GestureResponderEvent } from "react-native";
import type { UsageReport } from "@yume/protocol";
import { formatSlice } from "@yume/desktop/src/lib/format.ts";
import { addAmounts, amountIn, axisTicks, labelledSlices, type Metric, type UsageSummary } from "@yume/desktop/src/lib/usage.ts";
import { t } from "../i18n/index.ts";
import { amountText, tickText } from "../lib/usage.ts";
import { Text } from "./kit.tsx";
import { agentColors, alpha } from "./palette.ts";
import { useLook } from "./theme.tsx";

const HEIGHT = 180;
const AXIS = 52;

/** Stacked columns, one per slice of the report. A finger on the chart picks the slice read out below it, the highest one at first. */
export function UsageChart({ report, summary, metric, agentName }: { report: UsageReport; summary: UsageSummary; metric: Metric; agentName: (id: string) => string }) {
  const { sky, c } = useLook();
  const [picked, setPicked] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const { starts, unit } = report;
  const { agents } = summary;
  const count = starts.length;
  const totals = starts.map((_, i) => addAmounts(agents.map((a) => a.slices[i]!)));
  const heights = totals.map((a) => amountIn(metric, a));
  const highest = Math.max(...heights);
  const active = picked === null ? heights.indexOf(highest) : Math.min(picked, count - 1);
  const ticks = axisTicks(highest, metric === "cost" ? 0.01 : 1);
  const top = ticks.at(-1)!;
  const colorOf = (id: string) => agentColors(sky)[id] ?? c.inkMute;
  const textOf = (amount: (typeof totals)[number]) => amountText(metric, amount) ?? t.usage.noPrice;

  const pick = (i: number) => setPicked(Math.max(0, Math.min(count - 1, i)));
  const point = (e: GestureResponderEvent) => width > 0 && pick(Math.floor((e.nativeEvent.locationX / width) * count));
  const spent = agents.filter((a) => a.slices[active]!.tokens > 0);
  const when = formatSlice(starts[active]!, unit, "full");

  return (
    <View style={{ gap: 14 }}>
      <Text size="sm" font="bold" accessibilityRole="header">
        {t.usage.per[metric][unit]}
      </Text>
      <View>
        <View style={{ height: HEIGHT, marginLeft: AXIS, marginTop: 8 }}>
          {ticks.map((tick) => (
            <View key={tick} pointerEvents="none" style={{ position: "absolute", left: -AXIS, right: 0, bottom: (tick / top) * HEIGHT - 8, height: 17, flexDirection: "row", alignItems: "center" }}>
              <Text size="2xs" tone="inkMute" numberOfLines={1} maxFontSizeMultiplier={1} style={{ width: AXIS - 8, textAlign: "right", marginRight: 8 }}>
                {tickText(metric, tick, ticks[1]!)}
              </Text>
              <View style={{ flex: 1, height: 1, backgroundColor: tick === 0 ? c.cloudShade : c.cloudLine }} />
            </View>
          ))}
          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={t.usage.per[metric][unit]}
            accessibilityValue={{ text: [when, ...(spent.length > 1 ? spent.map((a) => `${agentName(a.id)} ${textOf(a.slices[active]!)}`) : []), `${t.usage.total} ${textOf(totals[active]!)}`].join(", ") }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={(e) => pick(active + (e.nativeEvent.actionName === "increment" ? 1 : -1))}
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
            onStartShouldSetResponder={() => true}
            onResponderGrant={point}
            onResponderMove={point}
            style={{ flex: 1, flexDirection: "row" }}
          >
            {starts.map((start, i) => (
              // The place of the finger is read in the whole plot, not in a column.
              <View key={start} pointerEvents="none" style={{ flex: 1, justifyContent: "flex-end", alignItems: "center", backgroundColor: i === active ? alpha(c.ink, 0.07) : "transparent" }}>
                {heights[i]! > 0 && (
                  <View style={{ width: "72%", maxWidth: 24, height: Math.max(2, (heights[i]! / top) * HEIGHT), flexDirection: "column-reverse", gap: count > 40 ? 0 : 1, borderTopLeftRadius: 4, borderTopRightRadius: 4, overflow: "hidden" }}>
                    {agents.map((a) => {
                      const value = amountIn(metric, a.slices[i]!);
                      // In hundredths: under 1 in all, flex parts leave the column partly empty.
                      return value > 0 && <View key={a.id} style={{ flexGrow: (value / heights[i]!) * 100, flexBasis: 0, backgroundColor: colorOf(a.id) }} />;
                    })}
                  </View>
                )}
              </View>
            ))}
          </View>
        </View>
        <View style={{ height: 17, marginLeft: AXIS, marginTop: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {width > 0 &&
            labelledSlices(count, 4).map((i) => {
              const last = i === count - 1;
              const middle = ((i + 0.5) / count) * width;
              return (
                <Text key={i} size="2xs" tone="inkMute" numberOfLines={1} maxFontSizeMultiplier={1} style={[{ position: "absolute", width: 72 }, last ? { right: 0, textAlign: "right" } : { left: Math.max(-AXIS, middle - 36), textAlign: "center" }]}>
                  {formatSlice(starts[i]!, unit, "short")}
                </Text>
              );
            })}
        </View>
      </View>
      <View style={{ gap: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Text size="sm" font="medium" style={{ flex: 1 }}>
            {when}
          </Text>
          <Text size="sm" font="bold">
            {textOf(totals[active]!)}
          </Text>
        </View>
        {/* Every agent keeps its line, so that nothing moves under the finger. */}
        {agents.length > 1 &&
          agents.map((a) => (
            <View key={a.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 4, height: 12, borderRadius: 2, backgroundColor: colorOf(a.id) }} />
              <Text size="xs" tone="inkSoft" numberOfLines={1} style={{ flex: 1 }}>
                {agentName(a.id)}
              </Text>
              <Text size="xs" tone={a.slices[active]!.tokens ? "ink" : "inkMute"}>
                {textOf(a.slices[active]!)}
              </Text>
            </View>
          ))}
      </View>
    </View>
  );
}
