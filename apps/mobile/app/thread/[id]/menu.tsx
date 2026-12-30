import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThreadUsageCard } from "../../../src/ui/ThreadUsageCard.tsx";
import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { t } from "../../../src/i18n/index.ts";
import { archiveThread, deleteThread, errorText, renameThread, reopenThread, togglePin, useApp } from "../../../src/state/store.ts";
import { askArchive } from "../../../src/ui/archive.ts";
import { ask, Button, Card, ErrorNote, Field, Row, useOnce } from "../../../src/ui/kit.tsx";

/** All that can be done with a thread, besides writing to it. */
export default function ThreadMenu() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { bottom } = useSafeAreaInsets();
  const router = useRouter();
  const thread = useApp((s) => s.threads.find((x) => x.id === id));
  const pinned = useApp((s) => s.pinnedThreads.includes(id));
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const once = useOnce();
  if (!thread) return null;

  const run = (action: () => Promise<unknown>, after: () => void) =>
    void once(async () => {
      setError(null);
      try {
        await action();
        after();
      } catch (e) {
        setError(errorText(e));
      }
    });
  const close = () => router.back();
  const go = (screen: "changes" | "files" | "terminal") => {
    close();
    router.push({ pathname: `/thread/[id]/${screen}`, params: { id } });
  };
  const archived = thread.archivedAt !== null;
  const toggle = () => (archived ? run(() => reopenThread(id), close) : askArchive(thread, () => run(() => archiveThread(thread), () => router.dismissTo("/"))));
  const erase = async () => {
    const { left } = await deleteThread(id);
    if (left) Alert.alert(thread.title, t.sidebar.deleteLeft(left.join(", ")));
  };
  const remove = () => ask(t.sidebar.deleteTitle, thread.worktree ? t.sidebar.deleteNote : undefined, t.common.delete, () => run(erase, () => router.dismissTo("/")), true);

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingTop: 28, paddingBottom: bottom + 16, gap: 16 }}>
      {title === null ? (
        <Card>
          <Row icon="pencil" title={t.common.rename} hint={thread.title} onPress={() => setTitle(thread.title)} />
          {!archived && !thread.bakuId && <Row icon="pin" title={pinned ? t.sidebar.unpin : t.sidebar.pin} onPress={() => {
            togglePin(id);
            close();
          }} />}
        </Card>
      ) : (
        <View style={{ gap: 10 }}>
          <Field value={title} onChangeText={setTitle} autoFocus selectTextOnFocus maxLength={200} accessibilityLabel={t.thread.title} returnKeyType="done" onSubmitEditing={() => title.trim() && run(() => renameThread(id, title.trim()), () => setTitle(null))} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label={t.common.cancel} grow onPress={() => setTitle(null)} />
            <Button label={t.common.save} kind="main" grow disabled={!title.trim()} onPress={() => run(() => renameThread(id, title.trim()), () => setTitle(null))} />
          </View>
        </View>
      )}
      {error && <ErrorNote text={error} />}
      <Card>
        <Row icon="diff" title={t.tools.changes} onPress={() => go("changes")} />
        <Row icon="folder" title={t.tools.files} onPress={() => go("files")} />
        <Row icon="terminal" title={t.thread.terminal} onPress={() => go("terminal")} />
      </Card>
      {/* A Baku keeps its conversation as long as it lives. */}
      {!thread.bakuId && (
        <Card>
          <Row icon="archive" title={archived ? t.sidebar.reopen : t.sidebar.archive} onPress={toggle} />
          <Row icon="trash" title={t.common.delete} danger onPress={remove} />
        </Card>
      )}
      <ThreadUsageCard key={id} thread={thread} />
    </ScrollView>
  );
}
