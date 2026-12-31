import { useEffect, useState } from "react";
import type { Thread } from "@yume/protocol";
import { FlatList, View } from "react-native";
import { useIsFocused, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { contendersOf, type ContenderState } from "@yume/desktop/src/lib/compare.ts";
import { t } from "../src/i18n/index.ts";
import { readOutcome, useApp } from "../src/state/store.ts";
import { AgentMark } from "../src/ui/AgentMark.tsx";
import { ConnectionBar } from "../src/ui/Connection.tsx";
import { Card, Empty, Header, Row, Text } from "../src/ui/kit.tsx";

export default function Compare() {
  const { bottom } = useSafeAreaInsets();
  const comparisons = useApp((s) => s.comparisons);
  const threads = useApp((s) => s.threads);
  const providers = useApp((s) => s.providers);
  const approvals = useApp((s) => s.approvals);
  const projects = useApp((s) => s.projects);
  return (
    <View style={{ flex: 1 }}>
      <Header title={t.compare.name} />
      <ConnectionBar />
      <FlatList
        contentContainerStyle={{ gap: 20, padding: 16, paddingBottom: bottom + 24 }}
        data={comparisons}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={<Empty icon="compare" title={t.usage.none} hint={t.compare.hint} />}
        renderItem={({ item }) => {
          const project = projects.find((p) => p.id === item.projectId);
          return (
            <Card title={[project?.name, t.compare.from(item.baseRef)].filter(Boolean).join(" · ")}>
              <Text font="bold" style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>{item.title}</Text>
              {contendersOf(item, threads).map((thread) => {
                const agent = providers.find((p) => p.id === thread.providerId)?.label ?? thread.providerId;
                const waiting = approvals.some((a) => a.threadId === thread.id);
                const kept = item.keptThreadId === thread.id;
                return (
                  <ContenderRow key={thread.id} thread={thread} agent={agent} waiting={waiting}
                    mergedInto={kept ? item.baseRef : null} />
                );
              })}
            </Card>
          );
        }}
      />
    </View>
  );
}

function ContenderRow({ thread, agent, waiting, mergedInto }: {
  thread: Thread; agent: string; waiting: boolean; mergedInto: string | null;
}) {
  const router = useRouter();
  const focused = useIsFocused();
  const connected = useApp((s) => s.connection.state === "open");
  const unread = useApp((s) => s.unread.includes(thread.id));
  const [outcome, setOutcome] = useState<ContenderState | null>(null);
  const idle = !thread.archivedAt && !waiting && thread.status === "idle";

  // Only visible idle contenders need history. Keep the verdict, never subscribe to deltas.
  useEffect(() => {
    setOutcome(null);
    if (!focused || !connected || !idle) return;
    let live = true;
    void readOutcome(thread).then((value) => { if (live) setOutcome(value); });
    return () => { live = false; };
  }, [focused, connected, idle, thread.id, thread.updatedAt]);

  const state = waiting ? "waiting" : thread.archivedAt ? "archived" : idle ? outcome : thread.status === "error" ? "failed" : "working";
  const hint = [unread && t.sidebar.unread, state && t.compare.states[state], mergedInto && t.compare.kept(mergedInto), thread.worktree?.branch];
  return (
    <Row left={<AgentMark id={thread.providerId} size={24} />}
      title={[agent, thread.model].filter(Boolean).join(" · ")}
      hint={hint.filter(Boolean).join(" · ")}
      selected={mergedInto !== null}
      onPress={() => router.push({ pathname: "/thread/[id]", params: { id: thread.id } })}
    />
  );
}
