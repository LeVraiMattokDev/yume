import { useEffect, useState } from "react";
import { View } from "react-native";
import type { Thread, ThreadUsage } from "@yume/protocol";
import { locale, t } from "../i18n/index.ts";
import { call, errorText, useApp } from "../state/store.ts";
import { Card, ErrorNote, Text } from "./kit.tsx";

export function ThreadUsageCard({ thread }: { thread: Thread }) {
  const connected = useApp((s) => s.connection.state === "open");
  const [usage, setUsage] = useState<ThreadUsage>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!connected) return;
    let live = true;
    setError("");
    void call("threads.usage", { threadId: thread.id }).then(
      (value) => live && setUsage(value),
      (e) => live && setError(errorText(e)),
    );
    return () => { live = false; };
  }, [connected, thread.id, thread.status, retry]);

  const number = (n: number) => n.toLocaleString(locale);
  if (!connected) return null;
  if (error) return <ErrorNote text={t.usage.title + ": " + error} onRetry={() => setRetry(retry + 1)} />;
  if (!usage || !usage.turns) return null;
  const input = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  return (
    <Card title={t.usage.title}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 4 }}>
        <Text font="medium">{t.thread.totalTitle(usage.turns)}</Text>
        <Text size="sm" tone="skyInk">{t.thread.totalTokens(number(input), number(usage.outputTokens))}</Text>
        {usage.costUsd !== null && (
          <Text size="xs" tone="inkMute">
            {t.thread.totalCost(usage.costUsd.toLocaleString(locale, { style: "currency", currency: "USD", maximumFractionDigits: 4 }))}
          </Text>
        )}
      </View>
    </Card>
  );
}
