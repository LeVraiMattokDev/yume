import { GlassPanel } from "../../../src/ui/Glass.tsx";
import { TerminalOutput } from "@yume/desktop/src/lib/terminal-output.ts";
import { memo, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text as NativeText, TextInput, View, type LayoutChangeEvent } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../../../src/i18n/index.ts";
import { EMPTY_INPUT, KEYS, runsOf, TerminalInput, type Run } from "../../../src/lib/terminal.ts";
import { Terminal } from "../../../src/lib/xterm.ts";
import { call, errorText, onDaemonEvent, openThread, useApp } from "../../../src/state/store.ts";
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

/** The shell of the thread, the same one as on the computer. Lines are typed in a field, where the keyboard of the phone is at ease. */
export default function ThreadTerminal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const computerId = useApp((s) => s.computerId);
  return <Shell key={`${computerId}:${id}`} id={id} />;
}

function Shell({ id }: { id: string }) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const connected = useApp((s) => s.connection.state === "open");
  const cwd = useApp((s) => s.threads.find((x) => x.id === id)?.cwd);
  const [char, setChar] = useState(0);
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [{ typed, ready, pending }, setInput] = useState(EMPTY_INPUT);
  const [input] = useState(() => new TerminalInput(setInput, (e) => setError(errorText(e))));
  const [exited, setExited] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [generation, setGeneration] = useState(0);
  const term = useRef<TerminalOutput | null>(null);
  const terminalId = useRef<string | null>(null);

  const cols = char && room ? Math.max(20, Math.floor((room.width - 2 * PADDING) / char)) : 0;
  const rows = room ? Math.max(4, Math.floor((room.height - 2 * PADDING) / LINE)) : 0;
  const size = useRef({ cols, rows });
  size.current = { cols, rows };
  const { night, nightInk: ink, glow: cursor } = c;

  // Its output is only sent to those who follow the thread.
  useEffect(() => openThread(id), [id]);

  const measured = cols > 0;
  useEffect(() => {
    if (!connected || !measured) return;
    let requested = size.current;
    const screen = new Terminal({ ...requested, scrollback: SCROLLBACK, allowProposedApi: true });
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      timer = undefined;
      const all: Line[] = [];
      for (let row = screen.buffer.active.length - 1; row >= 0; row--) all.push({ key: row, runs: runsOf(screen, row, { night, ink, cursor }) });
      // The empty lines under the last one written.
      const written = all.findIndex((l) => l.runs.length > 0);
      setLines(written < 0 ? [] : all.slice(written));
    };
    const schedule = () => {
      timer ??= setTimeout(draw, DRAW_MS);
    };
    const output = new TerminalOutput(screen, () => {
      const { cols, rows } = size.current;
      if (!cols) return;
      screen.resize(cols, rows);
      schedule();
      if (!terminalId.current || (cols === requested.cols && rows === requested.rows)) return;
      requested = size.current;
      void call("terminal.resize", { terminalId: terminalId.current, cols, rows }).catch(() => {});
    });
    term.current = output;
    const parsed = screen.onWriteParsed(() => {
      if (output.ready) schedule();
    });
    const off = onDaemonEvent((e) => {
      if (e.type === "terminal.data" && e.terminalId === terminalId.current) output.write(e.data);
      else if (e.type === "terminal.exit" && e.terminalId === terminalId.current) {
        terminalId.current = null;
        input.connect(null);
        setExited(true);
      }
    });
    setError(null);
    setLines([]);
    setExited(false);
    setRestarting(false);
    const start = async () => {
      if (!live) return;
      const session = await call("terminal.open", { threadId: id, ...requested });
      if (!live) return;
      terminalId.current = session.terminalId;
      if (session.windowsBuild) screen.options.windowsPty = { backend: "conpty", buildNumber: session.windowsBuild };
      await output.restore(session);
      if (!live || terminalId.current !== session.terminalId) return;
      input.connect((data) => call("terminal.input", { terminalId: session.terminalId, data }));
    };
    queueMicrotask(() => void start().catch((e: unknown) => live && setError(errorText(e))));
    return () => {
      // The shell goes on in the daemon: it is there again next time.
      live = false;
      terminalId.current = null;
      input.connect(null);
      off();
      parsed.dispose();
      clearTimeout(timer);
      output.dispose();
      screen.dispose();
      term.current = null;
    };
  }, [connected, measured, id, generation, night, ink, cursor, input]);

  // The keyboard came, or the phone was turned.
  useEffect(() => {
    if (!cols) return;
    const timer = setTimeout(() => term.current?.resize(), 150);
    return () => clearTimeout(timer);
  }, [cols, rows]);

  const enter = () => {
    if (!connected || restarting) return;
    if (exited) return setGeneration((g) => g + 1);
    if (ready) setError(null);
    void input.press("enter");
  };
  /** Tab completes what is typed: it goes to the shell first, and goes on there. */
  const key = (name: Exclude<keyof typeof KEYS, "enter">) => {
    tap();
    setError(null);
    void input.press(name);
  };
  const restart = async () => {
    const old = terminalId.current;
    const screen = term.current;
    if (old) {
      input.connect(null);
      setRestarting(true);
      try {
        await call("terminal.close", { terminalId: old });
      } catch (e) {
        if (term.current === screen) {
          setRestarting(false);
          setError(errorText(e));
        }
        return;
      }
    }
    if (term.current === screen) setGeneration((g) => g + 1);
  };
  const disabled = !connected || !ready;

  return (
    <View style={{ flex: 1, backgroundColor: c.nightDeep }}>
      <Header night title={t.thread.terminal} hint={cwd} right={<IconButton icon="refresh" color={c.nightMute} label={t.terminal.restartShell} onPress={restart} disabled={!connected || restarting || (!ready && !exited && !error)} />} />
      <ConnectionBar />
      {/* Ten characters wide: how many fit on a line is known from it. */}
      <NativeText allowFontScaling={false} onLayout={(e) => setChar(e.nativeEvent.layout.width / 10)} style={{ position: "absolute", opacity: 0, fontFamily: FONT.mono, fontSize: FONT_SIZE }}>
        MMMMMMMMMM
      </NativeText>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ flex: 1, backgroundColor: night }} onLayout={(e: LayoutChangeEvent) => setRoom({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
          <FlatList
            inverted
            data={lines}
            keyExtractor={(l) => String(l.key)}
            initialNumToRender={40}
            contentContainerStyle={{ padding: PADDING, flexGrow: 1, justifyContent: "flex-end" }}
            renderItem={({ item }) => <TerminalLine runs={item.runs} ink={ink} />}
          />
        </View>
        {error && (
          <View style={{ padding: 10 }}>
            <ErrorNote text={error} onRetry={() => setGeneration((g) => g + 1)} />
          </View>
        )}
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
              value={typed}
              onChangeText={(text) => input.type(text)}
              onSubmitEditing={enter}
              submitBehavior="submit"
              placeholder={exited ? t.terminal.restartShell : t.mobile.command}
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
          <IconButton icon={exited ? "refresh" : "send"} label={exited ? t.terminal.restartShell : t.composer.send} color={WHITE} disabled={!connected || restarting || pending || (!ready && !exited)} onPress={enter} style={{ backgroundColor: c.sky }} />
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
