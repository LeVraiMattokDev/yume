import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { GitDiff, GitFileChange } from "@yume/protocol";
import { t } from "../../../src/i18n/index.ts";
import { afterCommit, GitReview, reviewTarget, type GitAction, type Review } from "../../../src/lib/git-review.ts";
import { call, errorText, getState, onDaemonEvent, openThread, useApp } from "../../../src/state/store.ts";
import { ConnectionBar } from "../../../src/ui/Connection.tsx";
import { Diff } from "../../../src/ui/Diff.tsx";
import { Icon } from "../../../src/ui/Icon.tsx";
import { ask, Button, Empty, ErrorNote, Field, Header, IconButton, success, Text } from "../../../src/ui/kit.tsx";
import { useColors } from "../../../src/ui/theme.tsx";

interface ViewState {
  session: GitReview;
  review: Review;
}

/** What the agent changed: read it, throw some away, then commit, merge or open a pull request. */
export default function Changes() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const computerId = useApp((s) => s.computerId);
  return <ThreadChanges key={JSON.stringify([computerId, id])} id={id} computerId={computerId} />;
}

function ThreadChanges({ id, computerId }: { id: string; computerId: string | null }) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const focused = useIsFocused();
  const connection = useApp((s) => s.connection);
  const loaded = useApp((s) => s.loaded);
  const thread = useApp((s) => s.threads.find((x) => x.id === id));
  const target = reviewTarget(thread);
  const worktree = thread?.worktree;
  const connected = focused && connection.state === "open" && !!thread && !!computerId;
  // The daemon refuses to change anything for it, and without its worktree the files shown are those of the project.
  const archived = thread?.archivedAt !== null;
  const active = useRef<GitReview | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [view, setView] = useState<ViewState>();
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState({ text: "" });
  const [busy, setBusy] = useState<GitAction["name"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (session = active.current, pull = false) => {
    if (!session?.current()) return;
    clearTimeout(timer.current);
    setRefreshing(true);
    setPulling(pull);
    try {
      const review = await session.read();
      if (!review || !session.showing(review)) return;
      setView({ session, review });
      setReadError(null);
    } catch (e) {
      if (!session.current()) return;
      setReadError(errorText(e));
    }
    setRefreshing(false);
    setPulling(false);
  }, []);

  // The thread tells when its files change, to those who follow it.
  useEffect(() => focused ? openThread(id) : undefined, [id, focused]);
  useLayoutEffect(() => {
    setView(undefined);
    setReadError(null);
    setError(null);
    setDone(null);
    setBusy(null);
    setPulling(false);
    if (!connected) return;
    const session: GitReview = new GitReview(id, worktree?.branch, call, () => {
      const s = getState();
      return active.current === session && s.computerId === computerId && s.connection === connection &&
        reviewTarget(s.threads.find((x) => x.id === id)) === target;
    });
    active.current = session;
    void load(session);
    const off = onDaemonEvent((e) => {
      if (e.type !== "git.changed" || e.threadId !== id || !session.current()) return;
      session.invalidate();
      setRefreshing(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(session), 400);
    });
    return () => {
      active.current = null;
      off();
      clearTimeout(timer.current);
    };
  }, [connected, connection, computerId, id, target, worktree?.branch, load]);

  const status = view?.review.status;
  const switched = !archived && worktree && status?.isRepo && status.branch !== worktree.branch;
  const branch = switched ? null : view?.review.branch;
  const failure = error ?? readError ?? (switched ? t.git.switchBack(worktree.branch) : view?.review.branchError);
  const writable = connected && !archived && !switched && !refreshing && !readError && busy === null;
  const files = status?.files ?? [];
  const inCommits = branch?.files ?? [];
  const act = async (action: GitAction) => {
    if (!writable || !view || !view.session.current() || view.session.busy) return;
    const { session, review } = view;
    setBusy(action.name);
    setError(null);
    setDone(null);
    try {
      const result = await session.run(review, action, t.git.reviewAgain);
      if (!result || !session.current()) return;
      if (result.name === "commit") {
        setMessage((latest) => afterCommit(latest, message));
        setDone(t.git.committed(result.files, result.commit.slice(0, 7)));
      } else if (result.name === "merge") {
        setDone(t.git.merged(result.commits, result.base));
      } else if (result.name === "pr") {
        void WebBrowser.openBrowserAsync(result.url).catch(() => {});
        setDone(t.mobile.prDone);
      }
      success();
    } catch (e) {
      if (session.current()) setError(errorText(e));
    } finally {
      if (session.current()) {
        setBusy(null);
        void load(session);
      }
    }
  };
  const confirm = (question: string, label: string, action: GitAction) =>
    ask(question, undefined, label, () => void act(action), action.name === "discard");
  const row = (file: GitFileChange, committed: boolean) => {
    const key = `${committed}:${file.path}`;
    return view && (
      <ChangedFile
        key={key}
        view={view}
        file={file}
        committed={committed}
        open={open === key}
        onToggle={() => setOpen(open === key ? null : key)}
        onDiscard={writable ? (preview) => confirm(t.git.discardConfirm(file.path), t.git.discard, { name: "discard", file, preview }) : undefined}
      />
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title={t.tools.changes} hint={status?.branch ?? worktree?.branch} right={<IconButton icon="refresh" label={t.common.refresh} onPress={() => void load()} disabled={!connected} />} />
      <ConnectionBar />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 24, flexGrow: 1 }}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              tintColor={c.inkMute}
              onRefresh={() => void load(active.current, true)}
            />
          }
        >
          {failure && (
            <View style={{ padding: 16 }}>
              <ErrorNote text={failure} />
            </View>
          )}
          {!thread && loaded && <Empty icon="alert" title={t.thread.loadFailed} />}
          {connected && !status && !readError && <ActivityIndicator color={c.inkMute} style={{ marginTop: 48 }} />}
          {status && !status.isRepo && <Empty icon="branch" title={status.missing ? t.git.missing : status.refusal ? t.git.refused : t.git.notRepo} hint={status.refusal ?? undefined} />}
          {!failure && status?.isRepo && files.length + inCommits.length === 0 && <Empty icon="diff" title={t.mobile.noChanges} hint={t.mobile.changesHint} />}
          {files.map((file) => row(file, false))}
          {inCommits.length > 0 && (
            <Text size="xs" font="medium" tone="inkMute" accessibilityRole="header" style={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 6 }}>
              {t.git.inCommits}
            </Text>
          )}
          {inCommits.map((file) => row(file, true))}
        </ScrollView>
        {status?.isRepo && !archived && (files.length > 0 || Boolean(branch?.ahead) || done) && (
          <View style={{ gap: 10, padding: 12, paddingBottom: Math.max(bottom, 12), borderTopWidth: 1, borderTopColor: c.cloudLine, backgroundColor: c.cloud }}>
            {done && (
              <Text size="sm" tone="leafInk" accessibilityLiveRegion="polite">
                {done}
              </Text>
            )}
            {files.length > 0 && (
              <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
                <Field value={message.text} onChangeText={(text) => setMessage({ text })} multiline placeholder={t.git.commitPlaceholder(files.length)} accessibilityLabel={t.git.commitMessage} grow style={{ maxHeight: 120 }} />
                <Button label={t.git.commit} kind="main" busy={busy === "commit"} disabled={!writable || !message.text.trim()} onPress={() => void act({ name: "commit", message: message.text })} style={{ minHeight: 48 }} />
              </View>
            )}
            {branch && branch.ahead > 0 && (
              <>
                <Text size="xs" tone="inkMute">
                  {files.length ? t.git.commitFirst : t.git.aheadOf(branch.ahead, branch.base)}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button label={t.git.merge} icon="branch" grow busy={busy === "merge"} disabled={!writable || files.length > 0} onPress={() => confirm(t.git.mergeConfirm(branch.ahead, branch.base), t.git.merge, { name: "merge" })} />
                  <Button label={t.git.createPr} icon="external" grow busy={busy === "pr"} disabled={!writable || files.length > 0} onPress={() => confirm(t.git.prConfirm, t.git.createPr, { name: "pr" })} />
                </View>
              </>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

const LETTERS = { added: "A", untracked: "A", modified: "M", deleted: "D", renamed: "R", conflicted: "!" } as const;

function ChangedFile({ view, file, committed, open, onToggle, onDiscard }: {
  view: ViewState;
  file: GitFileChange;
  committed: boolean;
  open: boolean;
  onToggle: () => void;
  onDiscard?: (preview: GitDiff) => void;
}) {
  const c = useColors();
  const [preview, setPreview] = useState<{ view: ViewState; diff: GitDiff | null }>();
  const diff = preview?.view === view ? preview.diff : undefined;
  useEffect(() => {
    if (!open) return setPreview(undefined);
    let live = true;
    view.session.preview(view.review, file, committed).then(
      (diff) => live && diff && setPreview({ view, diff }),
      () => live && setPreview({ view, diff: null }),
    );
    return () => {
      live = false;
    };
  }, [open, view, file, committed]);

  const slash = file.path.lastIndexOf("/");
  const gone = file.status === "deleted" || file.status === "conflicted";
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: c.cloudLine }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onToggle} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: pressed ? c.cloudLine : undefined })}>
        <Text size="xs" font="monoMedium" tone={gone ? "emberInk" : file.status === "modified" ? "skyInk" : "leafInk"} accessibilityLabel={t.git.status[file.status]}>
          {LETTERS[file.status]}
        </Text>
        <View style={{ flex: 1 }}>
          <Text size="sm" font="medium" numberOfLines={1}>
            {file.path.slice(slash + 1)}
          </Text>
          {slash > 0 && (
            <Text size="2xs" tone="inkMute" numberOfLines={1} ellipsizeMode="head">
              {file.path.slice(0, slash)}
            </Text>
          )}
        </View>
        {file.additions ? (
          <Text size="xs" font="mono" tone="leafInk">
            +{file.additions}
          </Text>
        ) : null}
        {file.deletions ? (
          <Text size="xs" font="mono" tone="emberInk">
            -{file.deletions}
          </Text>
        ) : null}
        <Icon name={open ? "down" : "right"} size={16} color={c.inkMute} />
      </Pressable>
      {open && (
        <View>
          {diff === null ? (
            <Text size="sm" tone="emberInk" style={{ padding: 16 }}>
              {t.git.diffFailed}
            </Text>
          ) : !diff ? (
            <ActivityIndicator color={c.inkMute} style={{ padding: 20 }} />
          ) : diff.binary || !diff.diff ? (
            <Text size="sm" tone="inkMute" style={{ padding: 16 }}>
              {diff.binary ? t.git.binary : t.git.noChanges}
            </Text>
          ) : (
            <Diff diff={diff.diff} truncated={diff.truncated} />
          )}
          {!committed && diff && onDiscard && <Button label={t.git.discardFile} icon="trash" kind="plain" onPress={() => onDiscard(diff)} style={{ alignSelf: "flex-end" }} />}
        </View>
      )}
    </View>
  );
}
