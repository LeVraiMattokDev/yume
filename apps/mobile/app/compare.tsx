import { FlatList, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { contendersOf, contenderState } from "@yume/desktop/src/lib/compare.ts";
import { t } from "../src/i18n/index.ts";
import { useApp } from "../src/state/store.ts";
import { AgentMark } from "../src/ui/AgentMark.tsx";
import { ConnectionBar } from "../src/ui/Connection.tsx";
import { Card, Empty, Header, Row, Text } from "../src/ui/kit.tsx";

export default function Compare() {
  const router = useRouter();
  const { bottom } = useSafeAreaInsets();
  const comparisons = useApp((s) => s.comparisons);
  const threads = useApp((s) => s.threads);
  const providers = useApp((s) => s.providers);
  const messages = useApp((s) => s.messages);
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
            <Card title={[project?.name, t.compare.from(item.baseRef)].filter(Boolean).join(" / ")}>
              <Text font="bold" style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>{item.title}</Text>
              {contendersOf(item, threads).map((thread) => {
                const agent = providers.find((p) => p.id === thread.providerId)?.label ?? thread.providerId;
                const waiting = approvals.some((a) => a.threadId === thread.id);
                const kept = item.keptThreadId === thread.id;
                const state = waiting ? "waiting" : contenderState(thread, messages[thread.id] ?? []);
                return (
                  <Row key={thread.id} left={<AgentMark id={thread.providerId} size={24} />}
                    title={[agent, thread.model].filter(Boolean).join(" / ")}
                    hint={[waiting || !kept ? t.compare.states[state] : t.compare.kept(item.baseRef), thread.worktree?.branch].filter(Boolean).join(" / ")}
                    selected={kept}
                    onPress={() => router.push({ pathname: "/thread/[id]", params: { id: thread.id } })}
                  />
                );
              })}
            </Card>
          );
        }}
      />
    </View>
  );
}
