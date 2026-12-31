import { ScrollView, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useNavigation, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../src/i18n/index.ts";
import { useIsRepo } from "../src/lib/repo.ts";
import { getState, NEW_DRAFT, set, startThread, useApp } from "../src/state/store.ts";
import { Chip, Composer } from "../src/ui/Composer.tsx";
import { ConnectionBar } from "../src/ui/Connection.tsx";
import { Empty, Header, Text } from "../src/ui/kit.tsx";

/** A new thread: where it works, with which agent, and its first message. */
export default function New() {
  const router = useRouter();
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const computerId = useApp((s) => s.computerId);
  const next = useApp((s) => s.next);
  const known = useApp((s) => s.providers.length > 0);
  const project = useApp((s) => s.projects.find((p) => p.id === s.next.projectId));
  const isRepo = useIsRepo(next.projectId);
  const worktree = next.worktree && isRepo;

  return (
    <View style={{ flex: 1 }}>
      <Header title={t.sidebar.newThread} />
      <ConnectionBar />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
          {known && !next.providerId ? (
            <Empty icon="alert" title={t.noAgent.title} hint={t.noAgent.install} />
          ) : (
            <Text size="xl" font="display" style={{ textAlign: "center", paddingHorizontal: 24 }}>
              {t.welcome.prompt}
            </Text>
          )}
        </ScrollView>
        <View style={{ gap: 8, paddingHorizontal: 10, paddingBottom: Math.max(bottom, 20) + 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: 4 }}>
            <Chip icon="folder" title={t.welcome.target} label={project?.name ?? t.welcome.noProject} onPress={() => router.push({ pathname: "/choose", params: { what: "project" } })} />
            {isRepo && <Chip icon="branch" title={t.composer.workspace} label={worktree ? t.composer.isolatedBranch : t.composer.projectFolder} onPress={() => router.push({ pathname: "/choose", params: { what: "workspace" } })} />}
          </View>
          <Composer
            key={computerId}
            draftKey={NEW_DRAFT}
            placeholder={t.mobile.placeholder}
            autoFocus
            disabled={!next.providerId}
            onSend={async () => {
              if (next.worktree !== worktree) set((s) => ({ next: { ...s.next, worktree } }));
              const id = await startThread();
              // In its place: "back" leads to the list. Unless the user went elsewhere meanwhile.
              if (id && getState().computerId === computerId && navigation.isFocused()) router.replace({ pathname: "/thread/[id]", params: { id } });
            }}
          />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
