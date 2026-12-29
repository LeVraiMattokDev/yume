import { memo, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, useReducedMotion } from "react-native-reanimated";
import { relativeTo } from "@yume/desktop/src/lib/paths.ts";
import { toolTitle } from "@yume/desktop/src/lib/requests.ts";
import { commandOf, inputText, mcpInputOf, summarize, workSentence, type ApprovalPart, type Step, type ToolPart } from "@yume/desktop/src/lib/work.ts";
import { t } from "../i18n/index.ts";
import { Printed } from "./Code.tsx";
import { Diff } from "./Diff.tsx";
import { Icon } from "./Icon.tsx";
import { Text } from "./kit.tsx";
import { Markdown } from "./Markdown.tsx";
import { useColors } from "./theme.tsx";

/** What a call was asked and what came out of it. */
export function ToolDetails({ tool }: { tool: ToolPart }) {
  const asked = mcpInputOf(tool);
  const command = commandOf(tool.input);
  if (tool.diff) return <Diff diff={tool.diff} framed />;
  const text = [command && `$ ${command}`, asked, tool.output].filter(Boolean).join("\n\n");
  return text ? <Printed text={text} /> : null;
}

/** What an agent wants to do, before it is allowed. */
export function AskedDetails({ part, about }: { part: Pick<ApprovalPart, "title" | "input">; about?: ToolPart }) {
  const asked = mcpInputOf(part);
  const command = commandOf(part.input);
  if (asked || command) return <Printed text={(asked ?? command)!} lines={14} />;
  const diff = inputText(part.input, "diff") ?? about?.diff;
  if (diff) return <Diff diff={diff} framed />;
  const content = inputText(part.input, "content", "new_string");
  return content ? <Printed text={content} lines={14} /> : null;
}

function StepLine({ step, cwd }: { step: Step; cwd: string }) {
  const c = useColors();
  const { part, answer } = step;
  const [open, setOpen] = useState(false);
  if (part.kind === "approval") return <StepText text={toolTitle(part.title, t)} note={part.status === "pending" ? undefined : t.message[part.status]} />;
  if (part.kind === "reasoning") {
    return (
      <View style={{ paddingVertical: 4, opacity: 0.85 }}>
        <Markdown text={part.text} />
      </View>
    );
  }
  const note = answer === "denied" || answer === "expired" ? t.message[answer] : part.status === "error" ? t.common.error : part.warning ? t.message.stepsWarned(1) : undefined;
  return (
    <View style={{ gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, opacity: pressed ? 0.6 : 1 })}>
        <StepText text={relativeTo(toolTitle(part.title, t), cwd)} note={note} tone={part.warning ? "inkMute" : undefined} />
        <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
          <Icon name="right" size={14} color={c.inkMute} />
        </View>
      </Pressable>
      {open && <ToolDetails tool={part} />}
    </View>
  );
}

const StepText = ({ text, note, tone = "emberInk" }: { text: string; note?: string; tone?: "emberInk" | "inkMute" }) => (
  <Text size="xs" font="mono" tone="inkSoft" numberOfLines={2} style={{ flexShrink: 1 }}>
    {text}
    {note && (
      <Text size="xs" tone={tone}>
        {`  ${note}`}
      </Text>
    )}
  </Text>
);

/** What the agent did between two texts, in one quiet line. A tap opens its steps. */
export const Work = memo(function Work({ steps, live, cwd }: { steps: Step[]; /** The last thing of a reply being written. */ live: boolean; cwd: string }) {
  const c = useColors();
  const still = useReducedMotion();
  const [open, setOpen] = useState(false);
  const summary = summarize(steps);
  const last = steps.at(-1)!.part;
  // The step under way says more than a count.
  const now = live && last.kind === "tool" && last.status === "running" ? relativeTo(toolTitle(last.title, t), cwd) : null;
  return (
    <View style={{ gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} hitSlop={4} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, opacity: pressed ? 0.6 : 1 })}>
        {live && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.glow }} />}
        <Text size="sm" tone="inkMute" numberOfLines={1} style={{ flexShrink: 1 }}>
          {now ?? workSentence(steps, summary, t)}
        </Text>
        {summary.additions > 0 && (
          <Text size="xs" font="mono" tone="leafInk">
            +{summary.additions}
          </Text>
        )}
        {summary.deletions > 0 && (
          <Text size="xs" font="mono" tone="emberInk">
            -{summary.deletions}
          </Text>
        )}
        {summary.failed > 0 && (
          <Text size="xs" tone="emberInk">
            {t.message.stepsFailed(summary.failed)}
          </Text>
        )}
        {summary.warned > 0 && (
          <Text size="xs" tone="inkMute">
            {t.message.stepsWarned(summary.warned)}
          </Text>
        )}
        <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
          <Icon name="right" size={14} color={c.inkMute} />
        </View>
      </Pressable>
      {open && (
        <Animated.View entering={still ? undefined : FadeIn.duration(160)} style={{ borderLeftWidth: 2, borderLeftColor: c.cloudShade, paddingLeft: 12, gap: 2 }}>
          {steps.map((step, i) => (
            <StepLine key={i} step={step} cwd={cwd} />
          ))}
        </Animated.View>
      )}
    </View>
  );
});
