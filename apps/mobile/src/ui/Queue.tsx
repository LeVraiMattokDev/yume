import { GlassPanel } from "./Glass.tsx";
import { View } from "react-native";
import type { QueuedMessage } from "@yume/protocol";
import { t } from "../i18n/index.ts";
import { call } from "../state/store.ts";
import { IconButton, Text } from "./kit.tsx";
import { RADIUS } from "./palette.ts";
import { useColors } from "./theme.tsx";

/** Messages that leave by themselves once the reply is done. */
export function Queue({ queue }: { queue: QueuedMessage[] }) {
  const c = useColors();
  return (
    <GlassPanel radius={RADIUS.bubble} fallback={c.cloudLine} style={{ borderRadius: RADIUS.bubble, paddingLeft: 14, paddingVertical: 4 }}>
      {queue.map(({ id, threadId, text }) => {
        // Gone already when it fails: the list says so by itself.
        const act = (method: "threads.promote" | "threads.dequeue") => void call(method, { threadId, queueId: id }).catch(() => {});
        return (
          <View key={id} style={{ flexDirection: "row", alignItems: "center" }}>
            <Text size="sm" tone="inkSoft" numberOfLines={1} style={{ flex: 1 }}>
              {text.trim() || t.queue.attachmentsOnly}
            </Text>
            <IconButton icon="steer" size={18} label={t.queue.sendNow} onPress={() => act("threads.promote")} style={{ height: 38 }} />
            <IconButton icon="close" size={18} label={t.queue.remove(text)} onPress={() => act("threads.dequeue")} style={{ height: 38 }} />
          </View>
        );
      })}
    </GlassPanel>
  );
}
