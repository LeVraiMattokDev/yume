import { BakuFace } from "../../../src/ui/BakuFace.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, Platform, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fileIn } from "@yume/desktop/src/lib/paths.ts";
import { t } from "../../../src/i18n/index.ts";
import { streamingReply, threadRows, type ThreadRow } from "../../../src/lib/thread-rows.ts";
import { errorText, openThread, readThread, reopenThread, retryThread, sendDraft, useApp } from "../../../src/state/store.ts";
import { ApprovalCard } from "../../../src/ui/Approval.tsx";
import { Composer } from "../../../src/ui/Composer.tsx";
import { ConnectionBar } from "../../../src/ui/Connection.tsx";
import { Button, Empty, ErrorNote, Header, IconButton, Text } from "../../../src/ui/kit.tsx";
import { replyAgent } from "@yume/desktop/src/lib/reply-time.ts";
import { MessageRow, ReplyProgress } from "../../../src/ui/Message.tsx";
import { alpha, RADIUS } from "../../../src/ui/palette.ts";
import { Queue } from "../../../src/ui/Queue.tsx";
import { useColors } from "../../../src/ui/theme.tsx";

/** From this far above the end, a button leads back to it. */
const FAR_PX = 320;
const NOTHING: ThreadRow[] = [];

export default function ThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const router = useRouter();
  const { bottom } = useSafeAreaInsets();
  const thread = useApp((s) => s.threads.find((x) => x.id === id));
  const project = useApp((s) => s.projects.find((p) => p.id === thread?.projectId));
  const providers = useApp((s) => s.providers);
  const provider = providers.find((p) => p.id === thread?.providerId)?.label;
  const messages = useApp((s) => s.messages[id]);
  const queue = useApp((s) => s.queues[id]);
  const failure = useApp((s) => s.errors[id]);
  const approvals = useApp((s) => s.approvals);
  const connected = useApp((s) => s.connection.state === "open");
  const loaded = useApp((s) => s.loaded);
  const computerId = useApp((s) => s.computerId);
  const loadError = useApp((s) => s.loadErrors[id]);
  const [actionError, setError] = useState<string | null>(null);
  const error = loadError ?? actionError;
  const [far, setFar] = useState(false);
  const list = useRef<FlatList<ThreadRow>>(null);

  useEffect(() => {
    setError(null);
    return openThread(id);
  }, [id, computerId]);

  const rows = useMemo(() => (messages ? threadRows(messages) : NOTHING), [messages]);
  const asked = useMemo(() => approvals.filter((a) => a.threadId === id), [approvals, id]);
  const focused = useIsFocused();
  const visible = focused && connected && Boolean(thread && messages && !loadError);
  useEffect(() => {
    if (visible) return readThread(id);
  }, [visible, id, computerId]);
  const requestId = asked[0]?.requestId;
  useEffect(() => {
    if (focused && requestId && Platform.OS === "ios") Keyboard.dismiss();
  }, [focused, requestId]);
  const cwd = thread?.cwd ?? "";
  const running = thread?.status === "running";

  const onFile = useCallback(
    (href: string) => {
      const file = fileIn(href, cwd);
      if (file) router.push({ pathname: "/thread/[id]/files", params: { id, file: file.path } });
    },
    [cwd, id, router],
  );
  const latest = rows[0]?.key;
  const agent = provider ?? thread?.providerId ?? "";
  const renderItem = useCallback(
    ({ item }: { item: ThreadRow }) => (
      <MessageRow
        provider={replyAgent(item.message.providerId, thread?.providerId, agent, providers)}
        row={item}
        latest={item.key === latest}
        cwd={cwd}
        onFile={onFile}
      />
    ),
    [agent, thread?.providerId, providers, latest, cwd, onFile],
  );

  const baku = useApp((s) => thread?.bakuId ? s.bakus.find((b) => b.id === thread.bakuId) : undefined);
  if (!thread)
    return (
      <View style={{ flex: 1 }}>
        <Header title="" />
        <ConnectionBar />
        {loaded && <Empty icon="alert" title={t.thread.loadFailed} />}
      </View>
    );

  // Keep the timer mounted across text, reasoning and tool row changes.
  const progress = asked.length ? null : streamingReply(messages);
  const waiting = running && !asked.length && (rows[0]?.message.role === "user" || rows.length === 0);
  return (
    <View style={{ flex: 1 }}>
      <Header
        leading={thread.bakuId ? <BakuFace look={baku?.look} size={38} busy={running || asked.length > 0} /> : undefined}
        title={baku?.name ?? thread.title}
        hint={thread.bakuId ? baku?.job || t.baku.title : [project && !project.scratch ? project.name : t.welcome.noProject, thread.worktree?.branch].filter(Boolean).join(" · ")}
        onTitle={() => router.push({ pathname: "/thread/[id]/menu", params: { id } })}
        right={
          <>
            {Platform.OS !== "ios" && <IconButton icon="folder" label={t.tools.files} onPress={() => router.push({ pathname: "/thread/[id]/files", params: { id } })} />}
            <IconButton icon="diff" label={t.tools.changes} onPress={() => router.push({ pathname: "/thread/[id]/changes", params: { id } })} />
            <IconButton icon="more" label={t.thread.more} onPress={() => router.push({ pathname: "/thread/[id]/menu", params: { id } })} />
          </>
        }
      />
      <ConnectionBar />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>
          <FlatList
            ref={list}
            inverted
            data={rows}
            keyExtractor={(row) => row.key}
            renderItem={renderItem}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            ListEmptyComponent={connected && !running && !failure && !error && !asked.length && !thread.archivedAt ? (
              <Empty icon="sparkle" title={messages ? t.mobile.placeholder : t.common.loading} hint={messages ? agent : undefined} />
            ) : undefined}
            keyboardShouldPersistTaps="handled"
            // Reading further up, nothing moves when the agent goes on writing.
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
            initialNumToRender={12}
            windowSize={9}
            onScroll={({ nativeEvent }) => setFar(nativeEvent.contentOffset.y > FAR_PX)}
            scrollEventThrottle={100}
            contentContainerStyle={{ gap: 14, paddingHorizontal: 16, paddingVertical: 16 }}
            // An inverted list: its header is at the bottom.
            ListHeaderComponent={
              progress || waiting || failure || error ? (
                <View style={{ gap: 10 }}>
                  {progress ? (
                    <ReplyProgress key={progress.id} message={progress} provider={replyAgent(progress.providerId, thread.providerId, agent, providers)} />
                  ) : waiting && (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.glow }} />
                      <Text size="sm" tone="inkMute">
                        {t.message.working(provider ?? thread.providerId)}
                      </Text>
                    </View>
                  )}
                  {failure && !running && <ErrorNote text={failure} />}
                  {error && <ErrorNote text={`${t.thread.loadFailed} ${error}`} onRetry={() => { setError(null); retryThread(id); }} />}
                </View>
              ) : undefined
            }
          />
          {far && (
            <View style={{ position: "absolute", bottom: 8, alignSelf: "center" }}>
              <Button label={t.thread.latest} icon="arrowDown" onPress={() => list.current?.scrollToOffset({ offset: 0, animated: true })} style={{ minHeight: 38, borderRadius: RADIUS.full, boxShadow: `0 4px 12px ${alpha(c.nightDeep, 0.18)}` }} />
            </View>
          )}
        </View>
        <View style={{ gap: 8, paddingHorizontal: 10, paddingTop: 6, paddingBottom: Math.max(bottom, 10) }}>
          {asked[0] && <ApprovalCard key={asked[0].requestId} request={asked[0]} messages={messages} cwd={cwd} more={asked.length - 1} />}
          {queue && queue.length > 0 && <Queue queue={queue} />}
          {thread.archivedAt ? (
            <View style={{ alignItems: "center", gap: 10, paddingVertical: 8 }}>
              <Text size="sm" tone="inkMute">
                {t.thread.archivedNote}
              </Text>
              <Button label={t.thread.reopen} onPress={() => void reopenThread(id).catch((e: unknown) => setError(errorText(e)))} />
            </View>
          ) : (
            <Composer
              key={computerId}
              draftKey={id}
              thread={thread}
              placeholder={t.mobile.placeholder}
              onSend={(delivery) => {
                list.current?.scrollToOffset({ offset: 0, animated: true });
                void sendDraft(id, delivery);
              }}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
