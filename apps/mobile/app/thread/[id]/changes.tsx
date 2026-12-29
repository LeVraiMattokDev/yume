import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { GitDiff, GitFileChange, GitStatus, RpcResult } from "@yume/protocol";
import { t } from "../../../src/i18n/index.ts";
import { call, errorText, onDaemonEvent, openThread, useApp } from "../../../src/state/store.ts";
import { ConnectionBar } from "../../../src/ui/Connection.tsx";
import { Diff } from "../../../src/ui/Diff.tsx";
import { Icon } from "../../../src/ui/Icon.tsx";
import { ask, Button, Empty, ErrorNote, Field, Header, IconButton, success, Text, useOnce } from "../../../src/ui/kit.tsx";
import { useColors } from "../../../src/ui/theme.tsx";

/** What the agent changed: read it, throw some away, then commit, merge or open a pull request. */
export default function Changes() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const connected = useApp((s) => s.connection.state === "open");
  const worktree = useApp((s) => s.threads.find((x) => x.id === id)?.worktree);
  // The daemon refuses to change anything for it, and without its worktree the files shown are those of the project.
  const archived = useApp((s) => Boolean(s.threads.find((x) => x.id === id)?.archivedAt));
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [branch, setBranch] = useState<RpcResult<"git.branch"> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const once = useOnce();
  const hasWorktree = Boolean(worktree);

  const load = useCallback(async () => {
    try {
      const [now, ahead] = await Promise.all([call("git.status", { threadId: id }), hasWorktree ? call("git.branch", { threadId: id }).catch(() => null) : null]);
      setStatus(now);
      setBranch(ahead);
      setReadError(null);
    } catch (e) {
      setReadError(errorText(e));
    }
  }, [id, hasWorktree]);

  // The thread tells when its files change, to those who follow it.
  useEffect(() => openThread(id, () => {}), [id]);
  useEffect(() => {
    if (!connected) return;
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onDaemonEvent((e) => {
      if (e.type !== "git.changed" || e.threadId !== id) return;
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 400);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [connected, id, load]);

  /** `action` gives what to say once it is done; null when the list says it. */
  const act = (name: string, action: () => Promise<string | null>) =>
    void once(async () => {
      setBusy(name);
      setError(null);
      setDone(null);
      try {
        setDone(await action());
        success();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(null);
        void load();
      }
    });

  const confirm = (question: string, label: string, name: string, action: () => Promise<string | null>, destructive = false) =>
    ask(question, undefined, label, () => act(name, action), destructive);

  const failure = error ?? readError;
  const files = status?.files ?? [];
  const inCommits = branch?.files ?? [];
  const commit = () =>
    act("commit", async () => {
      const made = await call("git.commit", { threadId: id, message: message.trim() }, 120_000);
      setMessage("");
      return t.git.committed(made.files, made.commit.slice(0, 7));
    });
  const merge = () =>
    branch &&
    confirm(t.git.mergeConfirm(branch.ahead, branch.base), t.git.merge, "merge", async () => {
      const { commits, base } = await call("git.merge", { threadId: id }, 120_000);
      return t.git.merged(commits, base);
    });
  const pullRequest = () =>
    confirm(t.git.prConfirm, t.git.createPr, "pr", async () => {
      const { url } = await call("git.pullRequest", { threadId: id }, 180_000);
      // Its page: the pull request, or the form to open one.
      void WebBrowser.openBrowserAsync(url).catch(() => {});
      return t.mobile.prDone;
    });
  const discard = (file: GitFileChange) =>
    confirm(
      t.git.discardConfirm(file.path),
      t.git.discard,
      "discard",
      async () => {
        await call("git.discard", { threadId: id, path: file.path });
        return null;
      },
      true,
    );
  const row = (file: GitFileChange, committed: boolean) => {
    const key = `${committed}:${file.path}`;
    return <ChangedFile key={key} threadId={id} file={file} committed={committed} at={status!.at} open={open === key} onToggle={() => setOpen(open === key ? null : key)} onDiscard={archived ? undefined : () => discard(file)} />;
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
              onRefresh={() => {
                setPulling(true);
                void load().finally(() => setPulling(false));
              }}
            />
          }
        >
          {failure && (
            <View style={{ padding: 16 }}>
              <ErrorNote text={failure} />
            </View>
          )}
          {!status && !readError && <ActivityIndicator color={c.inkMute} style={{ marginTop: 48 }} />}
          {status && !status.isRepo && <Empty icon="branch" title={status.missing ? t.git.missing : status.refusal ? t.git.refused : t.git.notRepo} hint={status.refusal ?? undefined} />}
          {status?.isRepo && files.length + inCommits.length === 0 && <Empty icon="diff" title={t.mobile.noChanges} hint={t.mobile.changesHint} />}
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
                <Field value={message} onChangeText={setMessage} multiline placeholder={t.git.commitPlaceholder(files.length)} accessibilityLabel={t.git.commitMessage} grow style={{ maxHeight: 120 }} />
                <Button label={t.git.commit} kind="main" busy={busy === "commit"} disabled={!connected || !message.trim() || busy !== null} onPress={commit} style={{ minHeight: 48 }} />
              </View>
            )}
            {branch && branch.ahead > 0 && (
              <>
                <Text size="xs" tone="inkMute">
                  {files.length ? t.git.commitFirst : t.git.aheadOf(branch.ahead, branch.base)}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button label={t.git.merge} icon="branch" grow busy={busy === "merge"} disabled={!connected || files.length > 0 || busy !== null} onPress={merge} />
                  <Button label={t.git.createPr} icon="external" grow busy={busy === "pr"} disabled={!connected || files.length > 0 || busy !== null} onPress={pullRequest} />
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

function ChangedFile({ threadId, file, committed, at, open, onToggle, onDiscard }: { threadId: string; file: GitFileChange; committed: boolean; /** When the changes were read. */ at: number; open: boolean; onToggle: () => void; /** Absent when nothing can be thrown away. */ onDiscard?: () => void }) {
  const c = useColors();
  const [diff, setDiff] = useState<GitDiff | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    call("git.diff", { threadId, path: file.path, oldPath: file.oldPath, committed }).then(
      (d) => live && setDiff(d),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [open, threadId, file.path, file.oldPath, committed, at]);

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
          {failed ? (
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
          {!committed && onDiscard && <Button label={t.git.discardFile} icon="trash" kind="plain" onPress={onDiscard} style={{ alignSelf: "flex-end" }} />}
        </View>
      )}
    </View>
  );
}
