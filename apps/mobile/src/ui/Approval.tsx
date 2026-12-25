import { useMemo, useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import type { Message, PendingApproval } from "@yume/protocol";
import { clickCounts } from "@yume/desktop/src/lib/context-menu.ts";
import { relativeTo } from "@yume/desktop/src/lib/paths.ts";
import { askOf, toolTitle } from "@yume/desktop/src/lib/requests.ts";
import { groupParts, purposeOf, type ToolPart } from "@yume/desktop/src/lib/work.ts";
import { t } from "../i18n/index.ts";
import { answer, errorText } from "../state/store.ts";
import { Icon } from "./Icon.tsx";
import { Button, success, tap, Text, useOnce } from "./kit.tsx";
import { alpha, RADIUS } from "./palette.ts";
import { useColors } from "./theme.tsx";
import { AskedDetails } from "./Work.tsx";

/** The call a request is about: it holds the diff when the request does not. */
export function callAbout(messages: Message[] | undefined, requestId: string): ToolPart | undefined {
  for (const message of (messages ?? []).slice(-3)) {
    for (const group of groupParts(message.parts, true)) {
      if (group.kind === "single" && group.part.kind === "approval" && group.part.requestId === requestId) return group.about;
    }
  }
  return undefined;
}

/** The agent waits for an answer before it acts. Over the composer, so that it is never out of sight. */
export function ApprovalCard({ request, messages, cwd, more }: { request: PendingApproval; messages: Message[] | undefined; cwd: string; /** Requests behind this one. */ more: number }) {
  const c = useColors();
  const { height } = useWindowDimensions();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shownAt] = useState(Date.now);
  const once = useOnce();
  const about = useMemo(() => callAbout(messages, request.requestId), [messages, request.requestId]);
  const ask = askOf(request);
  const purpose = purposeOf(request);

  const decide = (decision: "allow" | "deny", remember = false) =>
    void once(async () => {
      // Once a request is answered the next one comes under the finger: a second tap is not for it.
      if (!clickCounts(shownAt, Date.now())) return;
      setBusy(true);
      setError(null);
      if (decision === "deny") tap();
      else success();
      try {
        await answer(request, decision, remember);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    });

  return (
    <View accessibilityRole="alert" style={{ borderRadius: RADIUS.bubble, borderWidth: 1, borderColor: alpha(c.glow, 0.8), backgroundColor: c.cloudWarm, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10 }}>
        <View style={{ width: 30, height: 30, borderRadius: RADIUS.chip, backgroundColor: alpha(c.glow, 0.3), alignItems: "center", justifyContent: "center" }}>
          <Icon name="shield" size={18} color={c.ink} />
        </View>
        <View style={{ flex: 1 }}>
          <Text size="sm" font={ask || purpose ? "medium" : "mono"} numberOfLines={3}>
            {ask ? `${t.baku.ask[ask.kind]} ${ask.about}` : (purpose ?? relativeTo(toolTitle(request.title, t), cwd))}
          </Text>
          {(more > 0 || ask?.site) && (
            <Text size="2xs" tone="inkMute">
              {[ask?.site, more > 0 && t.approvals.more(more)].filter(Boolean).join(" · ")}
            </Text>
          )}
        </View>
      </View>
      {!ask && (
        <ScrollView style={{ maxHeight: height * 0.3 }} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 12 }}>
          <AskedDetails part={request} about={about} />
        </ScrollView>
      )}
      {error && (
        <Text size="xs" tone="emberInk" style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
          {error}
        </Text>
      )}
      <View style={{ gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: c.cloudLine }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button label={ask ? t.baku.ask.no : t.message.deny} disabled={busy} onPress={() => decide("deny")} grow />
          <Button label={ask ? t.baku.ask.yes : t.message.allow} kind="main" disabled={busy} onPress={() => decide("allow")} grow />
        </View>
        {/* A purchase is asked for each time. */}
        {!ask && <Button label={t.message.allowThread} kind="plain" disabled={busy} onPress={() => decide("allow", true)} style={{ minHeight: 40 }} />}
      </View>
    </View>
  );
}
