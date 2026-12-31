import { GlassPanel } from "../../../src/ui/Glass.tsx";
import { TerminalOutput } from "@yume/desktop/src/lib/terminal-output.ts";
import { expectedSession, listTerminals, openParams, type TerminalTarget } from "@yume/desktop/src/lib/terminal-sessions.ts";
import { withTerminal } from "@yume/desktop/src/lib/terminal-tabs.ts";
import type { TerminalSize, TerminalSummary } from "@yume/protocol";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, ScrollView, Text as NativeText, TextInput, View, type LayoutChangeEvent } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../../../src/i18n/index.ts";
import type { ConnectionStatus } from "../../../src/lib/client.ts";
import { discoverTerminal, EMPTY_INPUT, KEYS, runsOf, terminalChoices, TerminalEvents, TerminalInput, type Run } from "../../../src/lib/terminal.ts";
import { Terminal } from "../../../src/lib/xterm.ts";
import { call, errorText, getState, onDaemonEvent, openThread, useApp } from "../../../src/state/store.ts";
import { ConnectionBar } from "../../../src/ui/Connection.tsx";
import { Icon, type IconName } from "../../../src/ui/Icon.tsx";
import { ErrorNote, FONT, Header, IconButton, tap, Text } from "../../../src/ui/kit.tsx";
import { RADIUS, WHITE } from "../../../src/ui/palette.ts";
import { useColors } from "../../../src/ui/theme.tsx";

const FONT_SIZE = 12;
const LINE = 17;
const PADDING = 12;
/** Lines kept above the screen. */
const SCROLLBACK = 1500;
/** The screen is drawn at most this often, however fast a program prints. */
const DRAW_MS = 50;

interface Line {
  key: number;
  runs: Run[];
}

interface Attachment {
  key: number;
  connection: ConnectionStatus;
  target: TerminalTarget;
  legacy: boolean;
  missing: boolean;
  confirmed: boolean;
}

function confirmDraft(slot: number, proceed: () => void) {
  Alert.alert(t.terminal.tab(slot), t.mobile.terminalDraft, [
    { text: t.common.cancel, style: "cancel" },
    { text: t.approvals.open, onPress: proceed },
  ]);
}

/** The shell of the thread, the same one as on the computer. Lines are typed in a field, where the keyboard of the phone is at ease. */
export default function ThreadTerminal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const computerId = useApp((s) => s.computerId);
  return <Shell key={`${computerId}:${id}`} id={id} />;
}

function Shell({ id }: { id: string }) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const connection = useApp((s) => s.connection);
  const connected = connection.state === "open";
  const cwd = useApp((s) => s.threads.find((x) => x.id === id)?.cwd);
  const [char, setChar] = useState(0);
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [following, setFollowing] = useState<TerminalSize | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [{ typed, ready, pending }, setInput] = useState(EMPTY_INPUT);
  const [input] = useState(() => new TerminalInput(setInput, (e) => setError(errorText(e))));
  const [exited, setExited] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [sessions, setSessions] = useState<TerminalSummary[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [listing, setListing] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const active = useRef<Attachment | null>(null);
  const last = useRef<TerminalTarget | null>(null);
  const term = useRef<TerminalOutput | null>(null);
  const shell = useRef<TerminalEvents | null>(null);

  const cols = char && room ? Math.max(20, Math.floor((room.width - 2 * PADDING) / char)) : 0;
  const rows = room ? Math.max(4, Math.floor((room.height - 2 * PADDING) / LINE)) : 0;
  const size = useRef({ cols, rows });
  size.current = { cols, rows };
  const { night, nightInk: ink, glow: cursor } = c;

  // Its output is only sent to those who follow the thread.
  useEffect(() => {
    const unsubscribe = openThread(id);
    return () => {
      active.current = null;
      unsubscribe();
    };
  }, [id]);

  // Invalidate callbacks immediately, before the next render switches the screen and keyboard.
  const attach = useCallback((target: TerminalTarget, legacy: boolean, missing = false, confirmed = false) => {
    if (connection !== getState().connection || connection.state !== "open") return;
    const next = { key: (active.current?.key ?? 0) + 1, connection, target, legacy, missing, confirmed };
    active.current = next;
    last.current = target;
    shell.current?.detach();
    input.select(target.slot);
    setFollowing(null);
    setExited(missing);
    setRestarting(false);
    setError(null);
    if (!missing) setLines([]);
    setAttachment(next);
  }, [connection, input]);

  // Refresh only the list. Never resize or reopen the active shell just to discover its siblings.
  useEffect(() => {
    if (connection.state !== "open") return;
    let disposed = false;
    let listed = false;
    const before = active.current;
    const current = () => !disposed && connection === getState().connection;
    const exited = new Set<string>();
    const off = onDaemonEvent((e) => {
      if (!current() || e.type !== "terminal.exit" || e.threadId !== id) return;
      if (!listed) exited.add(e.terminalId);
      setSessions((items) => items?.filter((item) => item.terminalId !== e.terminalId) ?? null);
    });
    setListing(true);
    setRestarting(false);
    setError(null);
    void listTerminals(() => call("terminal.list", { threadId: id }, 5000), exited, t.mobile.terminalChanged).then((items) => {
      if (!current() || before !== active.current) return;
      setSessions(items);
      const target = discoverTerminal(items, last.current);
      if (!target && last.current) attach(last.current, items === null, true);
      else if (target && (active.current?.connection !== connection || !shell.current?.terminalId)) attach(target, items === null);
    }, (e) => {
      if (current()) setError(errorText(e));
    }).finally(() => {
      listed = true;
      if (current()) setListing(false);
    });
    return () => {
      disposed = true;
      off();
    };
  }, [connection, refresh, attach, id]);

  const measured = cols > 0;
  useEffect(() => {
    if (!attachment || attachment.missing || attachment.connection !== connection || !measured) return;
    const target = last.current!;
    let requested = size.current;
    const screen = new Terminal({ ...requested, scrollback: SCROLLBACK, allowProposedApi: true });
    let live = true;
    const current = () => live && active.current === attachment && connection === getState().connection;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      timer = undefined;
      if (!current()) return;
      const all: Line[] = [];
      for (let row = screen.buffer.active.length - 1; row >= 0; row--) all.push({ key: row, runs: runsOf(screen, row, { night, ink, cursor }) });
      // The empty lines under the last one written.
      const written = all.findIndex((l) => l.runs.length > 0);
      setLines(written < 0 ? [] : all.slice(written));
    };
    const schedule = () => {
      timer ??= setTimeout(draw, DRAW_MS);
    };
    const followGrid = (grid: TerminalSize) => {
      if (!current()) return;
      requested = grid;
      setFollowing(grid.cols === size.current.cols && grid.rows === size.current.rows ? null : grid);
      schedule();
    };
    const fit = async () => {
      const { terminalId } = events;
      const next = size.current;
      if (!current() || !terminalId || !next.cols) return;
      if (screen.cols === next.cols && screen.rows === next.rows) setFollowing(null);
      if (requested.cols === next.cols && requested.rows === next.rows) return;
      requested = next;
      try {
        await call("terminal.resize", { terminalId, ...next });
        await output.confirmSize(next);
      } catch {
        if (requested === next) followGrid({ cols: screen.cols, rows: screen.rows });
      }
    };
    const output = new TerminalOutput(screen, fit, followGrid);
    term.current = output;
    const parsed = screen.onWriteParsed(() => {
      if (output.ready) schedule();
    });
    const events = new TerminalEvents(id, (data, size) => output.write(data, size), () => {
      input.connect(null);
      setExited(true);
    });
    shell.current = events;
    const off = onDaemonEvent((e) => { if (current()) events.receive(e); });
    setError(null);
    setLines([]);
    setExited(false);
    setRestarting(false);
    const start = async () => {
      if (!current()) return;
      const session = await call("terminal.open", openParams(id, target, attachment.legacy, requested));
      if (!current()) return;
      if (!expectedSession(session, id, target)) {
        if (attachment.legacy) setExited(true);
        throw new Error(t.mobile.terminalChanged);
      }
      last.current = { slot: target.slot, terminalId: session.terminalId };
      if (!events.attach(session.terminalId)) return;
      setSessions((items) => items && withTerminal(items, session).sort((a, b) => a.slot - b.slot));
      if (session.windowsBuild) screen.options.windowsPty = { backend: "conpty", buildNumber: session.windowsBuild };
      await output.restore(session);
      if (!current() || events.terminalId !== session.terminalId) return;
      schedule();
      const accepted = input.connect((data) => {
        if (!current() || events.terminalId !== session.terminalId) return Promise.reject(new Error(t.mobile.terminalChanged));
        return call("terminal.input", { terminalId: session.terminalId, data });
      }, session.terminalId, attachment.confirmed);
      if (!accepted) {
        events.detach();
        setExited(true);
      }
    };
    queueMicrotask(() => void start().catch((e: unknown) => {
      if (!current()) return;
      events.detach();
      setError(e instanceof Error && "code" in e && e.code === "conflict" ? t.mobile.terminalChanged : errorText(e));
    }));
    return () => {
      // The shell goes on in the daemon: it is there again next time.
      live = false;
      events.detach();
      shell.current = null;
      input.connect(null);
      off();
      parsed.dispose();
      clearTimeout(timer);
      output.dispose();
      screen.dispose();
      term.current = null;
    };
  }, [connection, attachment, measured, id, night, ink, cursor, input]);

  // The keyboard came, or the phone was turned.
  useEffect(() => {
    if (!cols) return;
    const timer = setTimeout(() => term.current?.resize(), 150);
    return () => clearTimeout(timer);
  }, [cols, rows]);

  const slot = attachment?.target.slot ?? 1;
  const choices = terminalChoices(sessions, slot, exited);
  const current = () => attachment === active.current && connected && getState().connection === connection;
  const disabled = !connected || !ready || restarting || attachment?.connection !== connection;
  const changing = listing || restarting || pending || !connected || attachment?.connection !== connection || (!ready && !exited && !error);
  // Old daemons cannot prove which shell would answer terminal.open. Wait for a tap, never Enter.
  const needsRefresh = attachment?.legacy && attachment.missing && slot === 1;
  const replaced = exited && (sessions?.some((item) => item.slot === slot) || (attachment?.legacy && slot !== 1));
  const canRestart = !changing && !replaced && !needsRefresh && Boolean(ready || exited);
  const detached = !changing && error && !ready && !exited && attachment
    ? discoverTerminal(sessions, attachment.target)?.terminalId : null;
  const select = (item: TerminalTarget) => {
    const choose = (confirmed = false) => {
      if (current() && !changing) attach(item, sessions === null, false, confirmed);
    };
    if (!current() || changing) return;
    tap();
    if (!input.needsConfirmation(item.slot, item.terminalId)) return choose();
    confirmDraft(item.slot, () => choose(true));
  };
  const reload = () => {
    if (current() && !listing && !restarting) setRefresh((n) => n + 1);
  };
  const restart = async (old: string | null, confirmed = false) => {
    if (!attachment || !current() || !canRestart || old !== (shell.current?.terminalId ?? null)) return;
    if (!confirmed && input.needsConfirmation(slot, null)) return confirmDraft(slot, () => void restart(old, true));
    if (old) {
      shell.current?.detach();
      input.connect(null);
      setRestarting(true);
      try {
        await call("terminal.close", { terminalId: old });
      } catch (e) {
        if (current()) {
          setRestarting(false);
          setError(errorText(e));
        }
        return;
      }
    }
    if (current()) attach({ slot, terminalId: null }, attachment.legacy, false, confirmed);
  };
  // A replaced folder may prevent opening the old shell. Closing it is always an explicit choice.
  const stopDetached = async (terminalId: string) => {
    if (!current() || !detached || terminalId !== detached || shell.current?.terminalId) return;
    setRestarting(true);
    try {
      await call("terminal.close", { terminalId });
      if (!current()) return;
      setSessions((items) => items?.filter((item) => item.terminalId !== terminalId) ?? null);
      attach({ slot, terminalId: null }, false, true);
    } catch (e) {
      if (current()) {
        setRestarting(false);
        setError(errorText(e));
      }
    }
  };
  const actions = () => {
    if (!current()) return;
    const old = shell.current?.terminalId ?? null;
    Alert.alert(t.terminal.tab(slot), detached ? t.terminal.stopNote : old ? t.mobile.restartNote : undefined, [
      ...(sessions ? [{ text: t.mobile.refreshTerminals, onPress: reload }] : []),
      ...(detached ? [{ text: t.terminal.stop(slot), style: "destructive" as const, onPress: () => void stopDetached(detached) }] : []),
      ...(canRestart ? [{ text: t.terminal.restartShell, style: "destructive" as const, onPress: () => void restart(old) }] : []),
      { text: t.common.cancel, style: "cancel" },
    ]);
  };
  const key = (name: keyof typeof KEYS) => {
    if (!current()) return;
    if (exited && name === "enter") return void restart(null);
    if (disabled) return;
    if (name !== "enter") tap();
    setError(null);
    void input.press(name);
  };
  const enter = () => key("enter");
  const reconnect = () => select({ slot: 1, terminalId: null });

  return (
    <View style={{ flex: 1, backgroundColor: c.nightDeep }}>
      <Header night title={choices.length || slot !== 1 ? t.terminal.tab(slot) : t.thread.terminal} hint={cwd}
        right={connected && (listing || restarting || (!ready && !error && !exited)) ? <ActivityIndicator color={c.nightMute} style={{ width: 44, height: 44 }} accessibilityLabel={t.common.loading} /> :
          <View style={{ flexDirection: "row" }}>
            {following && ready && <IconButton icon="fit" color={c.glow} label={t.terminal.fit}
              onPress={() => { if (current()) term.current?.resize(); }} disabled={changing} />}
            <IconButton icon={sessions ? "more" : "refresh"} color={c.nightMute} label={sessions ? t.mobile.terminalActions : needsRefresh ? t.common.refresh : t.terminal.restartShell}
              onPress={needsRefresh ? reconnect : actions} disabled={changing || (!sessions && !canRestart && !needsRefresh)} />
          </View>} />
      <ConnectionBar />
      {choices.length > 0 && (
        <View accessibilityRole="tablist" accessibilityLabel={t.thread.terminal} style={{ flexDirection: "row", gap: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
          {choices.map((item) => {
            const selected = !exited && item.slot === slot;
            const name = item.shell.split(/[\\/]/).pop();
            return (
              <Pressable key={item.terminalId ?? "legacy"} accessibilityRole="tab" accessibilityLabel={[t.terminal.tab(item.slot), name].filter(Boolean).join(", ")}
                accessibilityState={{ selected, disabled: changing }} disabled={changing}
                onPress={() => { if (!selected) select(item); }}
                style={({ pressed }) => ({ flex: 1, minHeight: 44, paddingHorizontal: 6, alignItems: "center", justifyContent: "center",
                  borderRadius: RADIUS.chip, backgroundColor: selected || pressed ? c.sky : c.night })}>
                <Text font="monoMedium" size="2xs" maxFontSizeMultiplier={1.2} numberOfLines={1} color={selected ? WHITE : c.nightInk}>
                  {name ? `${item.slot} · ${name}` : t.terminal.tab(item.slot)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {/* Ten characters wide: how many fit on a line is known from it. */}
      <NativeText allowFontScaling={false} onLayout={(e) => setChar(e.nativeEvent.layout.width / 10)} style={{ position: "absolute", opacity: 0, fontFamily: FONT.mono, fontSize: FONT_SIZE }}>
        MMMMMMMMMM
      </NativeText>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ flex: 1, backgroundColor: night }} onLayout={(e: LayoutChangeEvent) => setRoom({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
          <ScrollView horizontal scrollEnabled={!!following && following.cols > cols} contentContainerStyle={{ flexGrow: 1 }}>
            <FlatList
              inverted
              data={lines}
              style={{ width: following && following.cols > cols ? Math.ceil(char * following.cols) + 2 * PADDING : room?.width }}
              keyExtractor={(l) => String(l.key)}
              initialNumToRender={40}
              contentContainerStyle={{ padding: PADDING, flexGrow: 1, justifyContent: "flex-end" }}
              renderItem={({ item }) => <TerminalLine runs={item.runs} ink={ink} />}
            />
          </ScrollView>
        </View>
        {error && (
          <View style={{ padding: 10 }}>
            <ErrorNote text={error} onRetry={connected && !listing ? reload : undefined} />
          </View>
        )}
        {exited && <Text size="xs" color={c.nightMute} style={{ paddingHorizontal: 12, paddingVertical: 4 }}>{needsRefresh ? t.mobile.refreshTerminals : replaced ? t.mobile.terminalChanged : t.terminal.exited}</Text>}
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 4, paddingHorizontal: 8, paddingTop: 8 }}>
          {(["escape", "tab", "ctrlC", "ctrlD"] as const).map((name) => (
            <Key key={name} label={t.mobile.keys[name]} disabled={disabled || (pending && name === "tab")} onPress={() => key(name)} />
          ))}
          <Key icon="up" label={t.mobile.keys.up} disabled={disabled} onPress={() => key("up")} />
          <Key icon="arrowDown" label={t.mobile.keys.down} disabled={disabled} onPress={() => key("down")} />
          <Key icon="back" label={t.mobile.keys.left} disabled={disabled} onPress={() => key("left")} />
          <Key icon="right" label={t.mobile.keys.right} disabled={disabled} onPress={() => key("right")} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 8, paddingBottom: Math.max(bottom, 10) }}>
          <GlassPanel night radius={RADIUS.control} fallback={night} style={{ flex: 1 }}>
            <TextInput
              key={attachment?.key}
              value={typed}
              editable={attachment !== null}
              onChangeText={(text) => { if (active.current === attachment) input.type(text); }}
              onSubmitEditing={enter}
              submitBehavior="submit"
              placeholder={exited && !replaced && !needsRefresh ? t.terminal.restartShell : t.mobile.command}
              placeholderTextColor={c.nightMute}
              selectionColor={c.glow}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              smartInsertDelete={false}
              keyboardAppearance="dark"
              returnKeyType="send"
              accessibilityLabel={t.mobile.command}
              style={{ minHeight: 46, color: ink, paddingHorizontal: 14, fontFamily: FONT.mono, fontSize: 14 }}
            />
          </GlassPanel>
          <IconButton icon={exited ? "refresh" : "send"} label={needsRefresh ? t.common.refresh : exited ? t.terminal.restartShell : t.composer.send} color={WHITE}
            disabled={needsRefresh ? changing : exited ? !canRestart : disabled || pending} onPress={needsRefresh ? reconnect : enter} style={{ backgroundColor: c.sky }} />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const TerminalLine = memo(
  function TerminalLine({ runs, ink }: { runs: Run[]; ink: string }) {
    return (
      <NativeText allowFontScaling={false} numberOfLines={1} ellipsizeMode="clip" style={{ fontFamily: FONT.mono, fontSize: FONT_SIZE, lineHeight: LINE, height: LINE, color: ink }}>
        {runs.map((r, i) => (
          <NativeText key={i} style={{ color: r.color ?? ink, backgroundColor: r.background ?? undefined, fontFamily: r.bold ? FONT.monoMedium : FONT.mono, opacity: r.dim ? 0.6 : 1, textDecorationLine: r.underline ? "underline" : "none" }}>
            {r.text}
          </NativeText>
        ))}
      </NativeText>
    );
  },
  // Every line is read again at each drawing, few of them change.
  (a, b) => a.ink === b.ink && JSON.stringify(a.runs) === JSON.stringify(b.runs),
);

function Key({ label, icon, disabled, onPress }: { label: string; icon?: IconName; disabled: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexGrow: 1, flexShrink: 1, minWidth: 30, height: 40, paddingHorizontal: 3, borderRadius: RADIUS.chip,
        alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.sky : c.night, opacity: disabled ? 0.5 : 1,
      })}
    >
      {icon ? (
        <Icon name={icon} size={18} color={c.nightInk} />
      ) : (
        <Text size="2xs" font="monoMedium" color={c.nightInk} maxFontSizeMultiplier={1.1} numberOfLines={1} adjustsFontSizeToFit>
          {label}
        </Text>
      )}
    </Pressable>
  );
}
