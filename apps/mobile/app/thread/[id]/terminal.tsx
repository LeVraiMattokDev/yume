import { GlassPanel } from "../../../src/ui/Glass.tsx";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text as NativeText, TextInput, View, type LayoutChangeEvent } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../../../src/i18n/index.ts";
import { KEYS, runsOf, type Run } from "../../../src/lib/terminal.ts";
import { Terminal } from "../../../src/lib/xterm.ts";
import { call, errorText, onDaemonEvent, openThread, useApp } from "../../../src/state/store.ts";
import { ConnectionBar } from "../../../src/ui/Connection.tsx";
import { Icon, type IconName } from "../../../src/ui/Icon.tsx";
import { ErrorNote, FONT, Header, IconButton, tap, Text } from "../../../src/ui/kit.tsx";
import { LightBar } from "../../../src/ui/LightBar.tsx";
import { RADIUS } from "../../../src/ui/palette.ts";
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
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const connected = useApp((s) => s.connection.state === "open");
  const cwd = useApp((s) => s.threads.find((x) => x.id === id)?.cwd);
  const [char, setChar] = useState(0);
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [exited, setExited] = useState(false);
  const [generation, setGeneration] = useState(0);
  const term = useRef<Terminal | null>(null);
  const terminalId = useRef<string | null>(null);

  const cols = char && room ? Math.max(20, Math.floor((room.width - 2 * PADDING) / char)) : 0;
  const rows = room ? Math.max(4, Math.floor((room.height - 2 * PADDING) / LINE)) : 0;
  const size = useRef({ cols, rows });
  size.current = { cols, rows };
  const { night, nightInk: ink, glow: cursor } = c;

  // Its output is only sent to those who follow the thread.
  useEffect(() => openThread(id, () => {}), [id]);

  const measured = cols > 0;
  useEffect(() => {
    if (!connected || !measured) return;
    const screen = new Terminal({ cols: size.current.cols, rows: size.current.rows, scrollback: SCROLLBACK, allowProposedApi: true });
    term.current = screen;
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
    const parsed = screen.onWriteParsed(() => {
      timer ??= setTimeout(draw, DRAW_MS);
    });
    const off = onDaemonEvent((e) => {
      if (e.type === "terminal.data" && e.terminalId === terminalId.current) screen.write(e.data);
      else if (e.type === "terminal.exit" && e.terminalId === terminalId.current) {
        terminalId.current = null;
        setExited(true);
      }
    });
    setError(null);
    setExited(false);
    call("terminal.open", { threadId: id, ...size.current }).then(
      (session) => {
        if (!live) return;
        terminalId.current = session.terminalId;
        if (session.backlog) screen.write(session.backlog);
      },
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      // The shell goes on in the daemon: it is there again next time.
      live = false;
      terminalId.current = null;
      off();
      parsed.dispose();
      clearTimeout(timer);
      screen.dispose();
      term.current = null;
    };
  }, [connected, measured, id, generation, night, ink, cursor]);

  // The keyboard came, or the phone was turned.
  useEffect(() => {
    if (!cols) return;
    const timer = setTimeout(() => {
      term.current?.resize(cols, rows);
      if (terminalId.current) void call("terminal.resize", { terminalId: terminalId.current, cols, rows }).catch(() => {});
    }, 150);
    return () => clearTimeout(timer);
  }, [cols, rows]);

  const send = useCallback((data: string) => {
    if (terminalId.current) call("terminal.input", { terminalId: terminalId.current, data }).catch((e: unknown) => setError(errorText(e)));
  }, []);
  const enter = () => {
    if (exited) return setGeneration((g) => g + 1);
    send(typed + KEYS.enter);
    setTyped("");
  };
  /** Tab completes what is typed: it goes to the shell first, and goes on there. */
  const key = (name: Exclude<keyof typeof KEYS, "enter">) => {
    tap();
    send((name === "tab" ? typed : "") + KEYS[name]);
    if (name === "tab") setTyped("");
  };
  const restart = () => {
    const old = terminalId.current;
    void (old ? call("terminal.close", { terminalId: old }).catch(() => {}) : Promise.resolve()).then(() => setGeneration((g) => g + 1));
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.nightDeep }}>
      <LightBar />
      <Header night title={t.thread.terminal} hint={cwd} right={<IconButton icon="refresh" color={c.nightMute} label={t.terminal.restartShell} onPress={restart} disabled={!connected} />} />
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
            <Key key={name} label={t.mobile.keys[name]} onPress={() => key(name)} />
          ))}
          <Key icon="up" label={t.mobile.keys.up} onPress={() => key("up")} />
          <Key icon="arrowDown" label={t.mobile.keys.down} onPress={() => key("down")} />
          <Key icon="back" label={t.mobile.keys.left} onPress={() => key("left")} />
          <Key icon="right" label={t.mobile.keys.right} onPress={() => key("right")} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 8, paddingBottom: Math.max(bottom, 10) }}>
          <GlassPanel night radius={RADIUS.control} fallback={night} style={{ flex: 1 }}>
            <TextInput
              value={typed}
              onChangeText={setTyped}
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
          <IconButton icon={exited ? "refresh" : "send"} label={exited ? t.terminal.restartShell : t.composer.send} color="#ffffff" disabled={!connected} onPress={enter} style={{ backgroundColor: c.sky }} />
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

function Key({ label, icon, onPress }: { label: string; icon?: IconName; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => ({ flexGrow: 1, minWidth: 34, height: 38, paddingHorizontal: 6, borderRadius: RADIUS.chip, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.sky : c.night })}>
      {icon ? (
        <Icon name={icon} size={18} color={c.nightInk} />
      ) : (
        <Text size="2xs" font="monoMedium" color={c.nightInk} maxFontSizeMultiplier={1.1}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}
