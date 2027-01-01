import { SpringButton } from "../src/ui/SpringButton.tsx";
import { BakuFace } from "../src/ui/BakuFace.tsx";
import { Glass, GlassPanel } from "../src/ui/Glass.tsx";
import { AgentMark } from "../src/ui/AgentMark.tsx";
import { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, SectionList, TextInput, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSpring, withTiming } from "react-native-reanimated";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import { useIsFocused, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { agentState, familyState, isAtWork, MAX_LEVEL, type AgentState } from "@yume/desktop/src/lib/sidebar.ts";
import { useMessageSearch } from "@yume/desktop/src/lib/message-search.ts";
import { SEARCH_MAX } from "@yume/protocol";
import { t } from "../src/i18n/index.ts";
import { modelLabel } from "../src/lib/choices.ts";
import { ageOf, listSections, sectionsOf, type FoldedLine, type ThreadFilter } from "../src/lib/format.ts";
import { archiveThread, call, errorText, reopenThread, retryThreads, setGroupByProject, toggleFold, togglePin, useApp } from "../src/state/store.ts";
import { askArchive } from "../src/ui/archive.ts";
import { ConnectionBar } from "../src/ui/Connection.tsx";
import { Icon } from "../src/ui/Icon.tsx";
import { Button, Empty, ErrorNote, FONT, IconButton, Segmented, tap, Text } from "../src/ui/kit.tsx";
import { alpha, PALETTES, RADIUS, WHITE } from "../src/ui/palette.ts";
import { Moon, SkyBackground } from "../src/ui/Sky.tsx";
import { SubagentMark } from "../src/ui/SubagentMark.tsx";
import { useColors } from "../src/ui/theme.tsx";

export default function Home() {
  const computerId = useApp((s) => s.computerId);
  // Keep the search and its messages on the computer where they were requested.
  return computerId ? <Threads key={computerId} /> : <Welcome />;
}

function Welcome() {
  const router = useRouter();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingTop: top + 24, paddingBottom: bottom + 24, paddingHorizontal: 28 }}>
      <SkyBackground />
      <View style={{ flex: 1, justifyContent: "center", gap: 16 }}>
        <Moon size={88} />
        <Text size="2xl" font="display" color={WHITE} accessibilityRole="header">
          {t.mobile.welcome}
        </Text>
        <Text color={alpha(WHITE, 0.92)} style={{ maxWidth: 340 }}>
          {t.mobile.welcomeHint}
        </Text>
      </View>
      <View style={{ gap: 14 }}>
        <SpringButton
          accessibilityRole="button"
          accessibilityLabel={t.mobile.pair}
          onPress={() => router.push("/pair")}
          style={{ alignSelf: "center", maxWidth: "100%", minHeight: 54, borderRadius: RADIUS.control, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: WHITE, paddingHorizontal: 18 }}
        >
          <Icon name="screen" size={18} color={PALETTES.day.ink} />
          <Text size="sm" font="medium" color={PALETTES.day.ink}>
            {t.mobile.pair}
          </Text>
        </SpringButton>
        <Text size="xs" color={alpha(WHITE, 0.88)} style={{ textAlign: "center" }}>
          {t.mobile.pairWhere}
        </Text>
      </View>
    </View>
  );
}

/** The minutes go by while the list is on screen. */
function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [focused, everyMs]);
  return now;
}

function Threads() {
  const c = useColors();
  const router = useRouter();
  const { top, bottom } = useSafeAreaInsets();
  const threads = useApp((s) => s.threads);
  const pins = useApp((s) => s.pinnedThreads);
  const replies = useApp((s) => s.unread);
  const comparisons = useApp((s) => s.comparisons);
  const bakusEnabled = useApp((s) => s.settings?.bakus);
  const bakus = useApp((s) => s.bakus);
  const projects = useApp((s) => s.projects);
  const approvals = useApp((s) => s.approvals);
  const listError = useApp((s) => s.listError);
  const connection = useApp((s) => s.connection);
  const connected = connection.state === "open";
  const loaded = useApp((s) => s.loaded);
  const computer = useApp((s) => s.computers.find((x) => x.id === s.computerId));
  const groupByProject = useApp((s) => s.groupByProject);
  const folded = useApp((s) => s.foldedThreads);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ThreadFilter>("all");
  const [closed, setClosed] = useState(() => new Set(["archive"]));
  const searching = Boolean(query.trim());
  const filtered = searching || filter !== "all";
  const now = useNow();
  const search = useMessageSearch(query, connection, call);

  const visible = useMemo(() => bakusEnabled ? threads : threads.filter((thread) => !thread.bakuId), [bakusEnabled, threads]);
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.scratch ? t.welcome.noProject : p.name])), [projects]);
  const botNames = useMemo(() => new Map(bakus.map((b) => [b.id, b.name])), [bakus]);
  const asking = useMemo(() => new Set(approvals.map((a) => a.threadId)), [approvals]);
  const unread = useMemo(() => new Set(replies), [replies]);
  const waiting = useMemo(() => {
    if (!approvals.length || filtered) return [];
    const ids = new Set(visible.map((thread) => thread.id));
    return approvals.filter((request) => ids.has(request.threadId));
  }, [visible, approvals, filtered]);
  const found = useMemo(() => sectionsOf(visible, query, now, {
    groupByProject, filter, asking, pins, unread, projects: names, bakus: botNames, comparisons, hits: search.hits,
  }), [visible, query, now, groupByProject, filter, asking, pins, unread, names, botNames, comparisons, search.hits]);
  const sections = useMemo(() => listSections(found, closed, filtered, new Set(folded)), [found, closed, filtered, folded]);
  const toggle = (key: string) => {
    tap();
    setClosed((before) => {
      const next = new Set(before);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const clear = () => {
    setQuery("");
    setFilter("all");
  };
  const noMatches = searching ? t.mobile.noResult : {
    all: t.mobile.noThreads, working: t.mobile.noWorking, attention: t.mobile.noAttention, unread: t.mobile.noUnread,
  }[filter];

  return (
    <View style={{ flex: 1, backgroundColor: c.skyZenith }}>
      <SkyBackground />
      <View style={{ paddingTop: top + 6, paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable accessibilityRole="button" accessibilityHint={t.sidebar.switchDaemon} onPress={() => router.push("/settings")} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingLeft: 4 }}>
            <Moon size={34} />
            <View style={{ flex: 1 }}>
              <Text size="lg" font="display" color={WHITE} accessibilityRole="header">
                Yume
              </Text>
              <Text size="2xs" color={alpha(WHITE, 0.9)} numberOfLines={1}>
                {computer?.name ?? ""}
              </Text>
            </View>
          </Pressable>
          {comparisons.length > 0 && (
            <Pressable accessibilityRole="button" onPress={() => router.push("/compare")}
              style={{ minHeight: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 5 }}>
              <Icon name="compare" color={WHITE} />
              <Text size="sm" font="medium" color={WHITE}>{t.compare.name}</Text>
            </Pressable>
          )}
          <IconButton icon="settings" label={t.settings.title} color={WHITE} onPress={() => router.push("/settings")} />
        </View>
        <GlassPanel radius={RADIUS.control} night tint={alpha(c.skyZenith, 0.32)} fallback={alpha(WHITE, 0.18)} style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 44, borderRadius: RADIUS.control, paddingLeft: 12 }}>
          <Icon name="search" color={WHITE} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            maxLength={SEARCH_MAX}
            placeholder={t.mobile.threadSearch}
            placeholderTextColor={alpha(WHITE, 0.85)}
            selectionColor={WHITE}
            returnKeyType="search"
            autoCorrect={false}
            maxFontSizeMultiplier={1.4}
            accessibilityLabel={t.sidebar.search}
            accessibilityHint={t.mobile.threadSearch}
            style={{ flex: 1, height: 44, paddingVertical: 0, color: WHITE, fontFamily: FONT.regular, fontSize: 16 }}
          />
          {query !== "" && <IconButton icon="close" label={t.artifacts.clearSearch} color={WHITE} onPress={() => setQuery("")} />}
        </GlassPanel>
      </View>

      <View style={{ flex: 1, borderTopLeftRadius: RADIUS.panel, borderTopRightRadius: RADIUS.panel, backgroundColor: c.cloud, overflow: "hidden" }}>
        <ConnectionBar />
        {connected && listError && <ErrorNote text={listError} onRetry={retryThreads} />}
        {search.failed && <ErrorNote text={t.palette.messagesUnavailable} onRetry={search.retry} />}
        {(visible.length > 0 || filtered) && <ThreadFilters filter={filter} onChange={setFilter} groupByProject={groupByProject} />}
        <SectionList<FoldedLine, ListSection>
          sections={sections}
          keyExtractor={(line) => line.thread.id}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: bottom + 120, flexGrow: 1 }}
          ListHeaderComponent={waiting[0] && <Asking threadId={waiting[0].threadId} count={waiting.length} />}
          ListEmptyComponent={
            (listError && connected) || search.failed ? undefined : loaded || searching ? (
              filtered ? (
                <Empty icon="search" title={search.pending ? t.palette.searching : noMatches}>
                  {!search.pending && <Button label={t.mobile.clearFilters} onPress={clear} />}
                </Empty>
              ) : (
                <Empty icon="sparkle" title={t.mobile.noThreads} hint={t.mobile.noThreadsHint} />
              )
            ) : connected ? <Empty icon="refresh" title={t.common.loading} /> : undefined
          }
          renderSectionHeader={({ section }) => searching && section.key === "earlier" ? null : (
            <SectionHeading section={section} names={names} onToggle={filtered ? undefined : toggle} />
          )}
          renderItem={({ item, section }) => (
            <ThreadRow line={item} project={item.thread.projectId === section.projectId ? null : names.get(item.thread.projectId) ?? t.welcome.noProject}
              asking={asking.has(item.thread.id)} family={familyState(item.inside, asking)} foldable={!filtered} now={now} />
          )}
        />
        <SpringButton
          accessibilityRole="button"
          accessibilityLabel={t.sidebar.newThread}
          onPress={() => router.push("/new")}
          style={{ position: "absolute", right: 18, bottom: bottom + 18, height: 56, paddingHorizontal: 20, borderRadius: RADIUS.full, flexDirection: "row", alignItems: "center", gap: 8, boxShadow: `0 8px 20px ${alpha(c.nightDeep, 0.28)}` }}
        >
          <Glass interactive radius={28} tint={c.sky} fallback={c.sky} />
          <Icon name="plus" size={22} color={WHITE} />
          <Text size="sm" font="medium" color={WHITE}>
            {t.sidebar.newThread}
          </Text>
        </SpringButton>
      </View>
    </View>
  );
}

function ThreadFilters({ filter, onChange, groupByProject }: { filter: ThreadFilter; onChange: (choice: ThreadFilter) => void; groupByProject: boolean }) {
  const c = useColors();
  const { width, fontScale } = useWindowDimensions();
  const room = width / Math.max(1, Math.min(1.2, fontScale));
  const compact = room < 380;
  const showLabel = room >= 440;
  return (
    <View style={{ paddingHorizontal: width < 350 ? 6 : 12, paddingTop: 10, paddingBottom: 4, flexDirection: "row", alignItems: "center", gap: width < 350 ? 4 : 8 }}>
      <View style={{ flex: 1 }}>
        <Segmented<ThreadFilter>
          label={t.sidebar.threadFilter}
          value={filter}
          options={[
            { id: "all", label: t.mobile.allThreads, accessibilityLabel: t.sidebar.allThreads },
            { id: "working", label: t.compare.states.working },
            { id: "attention", label: compact ? t.mobile.shortAttention : t.sidebar.attention, accessibilityLabel: t.sidebar.attention },
            { id: "unread", label: compact ? t.mobile.unread : t.sidebar.unread, accessibilityLabel: t.sidebar.unread },
          ]}
          onChange={onChange}
        />
      </View>
      <SpringButton
        accessibilityRole="switch"
        accessibilityLabel={t.sidebar.groupByProject}
        accessibilityState={{ checked: groupByProject }}
        onPress={() => {
          tap();
          setGroupByProject(!groupByProject);
        }}
        style={{ minWidth: 44, minHeight: 44, paddingHorizontal: 10, borderRadius: RADIUS.control, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: groupByProject ? c.sky : c.cloudLine }}
      >
        <Icon name="folder" size={18} color={groupByProject ? WHITE : c.inkSoft} />
        {showLabel && <Text size="xs" font="medium" color={groupByProject ? WHITE : c.inkSoft} maxFontSizeMultiplier={1.2}>{t.palette.projects}</Text>}
      </SpringButton>
    </View>
  );
}

type ListSection = ReturnType<typeof listSections>[number];

function SectionHeading({ section, names, onToggle }: { section: ListSection; names: ReadonlyMap<string, string>; onToggle?: (key: string) => void }) {
  const c = useColors();
  const { key, expanded, count, projectId } = section;
  const title = projectId ? names.get(projectId) ?? t.project.defaultName :
    key === "pinned" ? t.sidebar.pinned : key === "messages" ? t.palette.messages : key === "bakus" ? t.baku.title :
    key === "archive" ? t.mobile.archive : key === "today" ? t.mobile.today : t.mobile.earlier;
  const foldable = projectId !== undefined || key === "archive";
  const toggle = foldable && onToggle;
  const contents = (
    <>
      {foldable && <Icon name={projectId ? "folder" : "archive"} size={16} color={c.inkMute} />}
      {key === "pinned" && <Icon name="pin" size={16} color={c.inkMute} />}
      <Text size="xs" font="medium" tone={foldable ? "inkSoft" : "inkMute"} numberOfLines={1} style={{ flexShrink: 1 }}>{title}</Text>
      {foldable && <Text size="2xs" tone="inkMute">{count}</Text>}
      {toggle && <Icon name={expanded ? "down" : "right"} size={16} color={c.inkMute} />}
    </>
  );
  const style = { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 18 } as const;
  return toggle ? (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => toggle(key)}
      style={({ pressed }) => ({ ...style, minHeight: 44, backgroundColor: pressed ? c.cloudLine : undefined })}>
      {contents}
    </Pressable>
  ) : (
    <View accessible accessibilityRole="header" style={{ ...style, paddingTop: 12, paddingBottom: 4 }}>{contents}</View>
  );
}

/** Agents that wait for an answer: the one that waits the longest is a tap away. */
function Asking({ threadId, count }: { threadId: string; count: number }) {
  const c = useColors();
  const router = useRouter();
  const title = useApp((s) => s.threads.find((x) => x.id === threadId)?.title);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/thread/[id]", params: { id: threadId } })}
      style={({ pressed }) => ({ marginHorizontal: 12, marginTop: 6, padding: 12, borderRadius: RADIUS.control, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.8 : 1 })}
    >
      <Glass interactive radius={RADIUS.control} tint={alpha(c.glow, 0.22)} fallback={alpha(c.glow, 0.22)} />
      <Icon name="shield" size={22} color={c.ink} />
      <View style={{ flex: 1 }}>
        <Text size="sm" font="medium">
          {t.approvals.waiting(count)}
        </Text>
        {title && (
          <Text size="xs" tone="inkSoft" numberOfLines={1}>
            {title}
          </Text>
        )}
      </View>
      <Icon name="right" color={c.inkSoft} />
    </Pressable>
  );
}

/** What the thread is up to, in one dot. */
function StateDot({ color, busy }: { color: string; busy: boolean }) {
  const still = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = busy && !still ? withRepeat(withTiming(0.35, { duration: 700 }), -1, true) : 1;
  }, [busy, still, pulse]);
  const motion = useAnimatedStyle(() => ({ opacity: pulse.value }));
  // A new view for each color: Android forgets the rounded corners of one that was transparent.
  return <Animated.View key={color} style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }, motion]} />;
}

function SwipeAction({ icon, label, onPress }: { icon: "archive" | "pin"; label: string; onPress: () => void }) {
  const c = useColors();
  const color = icon === "pin" ? WHITE : c.inkSoft;
  return (
    <Pressable accessible={false} onPress={onPress}
      style={{ minWidth: 96, minHeight: 48, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", gap: 2, backgroundColor: icon === "pin" ? c.sky : c.cloudLine }}>
      <Icon name={icon} color={color} />
      <Text size="2xs" color={color} maxFontSizeMultiplier={1.2}>{label}</Text>
    </Pressable>
  );
}

/** How far each level of sub-agents stands from the one above, and where its guide line comes down: under the icon of the thread. */
const INDENT = 26;
const GUIDE = 23;

/** Lines from a thread down to its sub-agents, with a turn into each of them. */
function Guides({ guides }: { guides: boolean[] }) {
  const c = useColors();
  return guides.map((goesOn, i) => {
    const left = GUIDE + i * INDENT;
    const own = i === guides.length - 1;
    return (
      <View key={i} pointerEvents="none" style={{ position: "absolute", left, top: 0, bottom: 0, width: 9 }}>
        {goesOn && <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 1, backgroundColor: c.cloudShade }} />}
        {own && (goesOn
          ? <View style={{ position: "absolute", left: 1, top: "50%", width: 8, height: 1, backgroundColor: c.cloudShade }} />
          : <View style={{ position: "absolute", left: 0, top: 0, height: "50%", width: 9, borderLeftWidth: 1, borderBottomWidth: 1, borderBottomLeftRadius: 7, borderColor: c.cloudShade }} />)}
      </View>
    );
  });
}

/** Folds the sub-agents of a thread, and counts them. Folded, it also tells what they are up to. */
function FoldButton({ count, folded, state, onPress }: { count: number; folded: boolean; state: AgentState; onPress?: () => void }) {
  const c = useColors();
  const still = useReducedMotion();
  const turn = useSharedValue(folded ? 1 : 0);
  useEffect(() => {
    turn.value = still ? Number(folded) : withSpring(Number(folded), { damping: 14, stiffness: 260, mass: 0.7 });
  }, [folded, still, turn]);
  const motion = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * -90}deg` }] }));
  // The row itself offers the action to a screen reader.
  return (
    <SpringButton accessible={false} disabled={!onPress} onPress={onPress} hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 32, paddingLeft: folded && state !== "done" ? 7 : 11, paddingRight: 6, borderRadius: RADIUS.full, backgroundColor: folded ? c.cloudLine : undefined }}>
      {folded && state !== "done" && <SubagentMark state={state} />}
      <Text size="xs" font="medium" tone="inkSoft">{count}</Text>
      {onPress && <Animated.View style={motion}><Icon name="down" size={16} color={c.inkMute} /></Animated.View>}
    </SpringButton>
  );
}

function ThreadRow({ line: { thread, nested, depth, guides, children, working, folded, hit, pinned, unread }, project, asking, family, foldable, now }: {
  line: FoldedLine; project: string | null; asking: boolean; family: AgentState; foldable: boolean; now: number;
}) {
  const c = useColors();
  const router = useRouter();
  const baku = useApp((s) => thread.bakuId ? s.bakus.find((b) => b.id === thread.bakuId) : undefined);
  const providers = useApp((s) => s.providers);
  const parentTitle = useApp((s) => (nested && thread.parentThreadId ? s.threads.find((x) => x.id === thread.parentThreadId)?.title : undefined));
  const archived = thread.archivedAt !== null;
  const busy = isAtWork(thread);
  /** What a sub-agent is up to, in its mark and next to its model. */
  const agent = nested ? agentState(thread, asking) : null;
  const canFold = children > 0 && foldable;
  const fold = () => {
    tap();
    toggleFold(thread.id);
  };
  const color = asking ? c.glow : busy ? c.sky : thread.status === "error" ? c.ember : unread ? c.leafInk : "transparent";
  const canPin = !archived && !thread.bakuId;
  const pinLabel = pinned ? t.sidebar.unpin : t.sidebar.pin;
  const archiveLabel = archived ? t.sidebar.reopen : t.sidebar.archive;
  const menu = () => {
    tap();
    router.push({ pathname: "/thread/[id]/menu", params: { id: thread.id } });
  };
  const pin = () => {
    tap();
    togglePin(thread.id);
  };
  const failed = (e: unknown) => Alert.alert(t.common.error, errorText(e));
  const toggle = () => {
    tap();
    if (archived) reopenThread(thread.id).catch(failed);
    else askArchive(thread, () => void archiveThread(thread).catch(failed));
  };
  const what = agent ? [modelLabel(providers, thread, t), agent !== "done" && agent !== "archived" && t.subagents.state[agent]].filter(Boolean).join(" · ") : asking ? t.sidebar.needsApproval : thread.status === "error" ? t.notify.failed : [thread.bakuId ? baku?.job || t.baku.noJob : project, thread.worktree?.branch].filter(Boolean).join(" · ");
  const status = [
    pinned && t.sidebar.pinned, unread && t.sidebar.unread, busy && !asking && t.common.running,
    agent === "done" && t.subagents.state.done, agent === "archived" && t.subagents.state.archived,
    parentTitle && t.subagents.under(parentTitle, depth),
    children > 0 && t.subagents.of(baku?.name ?? thread.title, children, working),
    hit && (asking || thread.status === "error") && what,
  ].filter(Boolean).join(", ");
  return (
    <Swipeable
      enabled={!thread.bakuId}
      friction={2}
      rightThreshold={48}
      overshootRight={false}
      renderRightActions={(_progress, _drag, row) => (
        <View style={{ flexDirection: "row" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {canPin && <SwipeAction icon="pin" label={pinLabel} onPress={() => {
            row.close();
            pin();
          }} />}
          <SwipeAction icon="archive" label={archiveLabel} onPress={() => {
            row.close();
            toggle();
          }} />
        </View>
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityValue={status ? { text: status } : undefined}
        accessibilityState={canFold ? { expanded: !folded } : undefined}
        accessibilityActions={[
          ...(canFold ? [{ name: "fold", label: folded ? t.mobile.showAgents : t.mobile.hideAgents }] : []),
          { name: "menu", label: t.sidebar.threadActions },
          ...(canPin ? [{ name: "pin", label: pinLabel }] : []),
          ...(!thread.bakuId ? [{ name: "archive", label: archiveLabel }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          if (actionName === "fold" && canFold) fold();
          else if (actionName === "menu") menu();
          else if (actionName === "pin" && canPin) pin();
          else if (actionName === "archive" && !thread.bakuId) toggle();
        }}
        onPress={() => router.push({ pathname: "/thread/[id]", params: { id: thread.id } })}
        onLongPress={menu}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: what || hit ? 60 : 48, paddingLeft: 14 + Math.min(depth, MAX_LEVEL) * INDENT, paddingRight: 20, paddingVertical: 8, backgroundColor: pressed ? c.cloudLine : c.cloud })}
      >
        <Guides guides={guides} />
        {agent ? <SubagentMark state={agent} /> : thread.bakuId ? <BakuFace look={baku?.look} busy={asking || thread.status === "running"} /> : <AgentMark id={thread.providerId} />}
        {!agent && <StateDot color={color} busy={busy} />}
        <View style={{ flex: 1 }}>
          <Text size={nested ? "sm" : "base"} font={unread ? "bold" : undefined} tone={archived ? "inkSoft" : "ink"} numberOfLines={1}>
            {baku?.name ?? thread.title}
          </Text>
          {agent ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <AgentMark id={thread.providerId} size={13} />
              <Text size="xs" tone={agent === "failed" ? "emberInk" : "inkMute"} numberOfLines={1} style={{ flexShrink: 1 }}>{what}</Text>
            </View>
          ) : null}
          {(hit || (what && !agent)) ? (
            <Text size="xs" tone={thread.status === "error" && !asking ? "emberInk" : "inkMute"} numberOfLines={hit ? 2 : 1}>
              {hit ? `${hit.before}${hit.match}${hit.after}`.replace(/\s+/g, " ").trim() : what}
            </Text>
          ) : null}
        </View>
        {children > 0 && <FoldButton count={children} folded={folded} state={family} onPress={canFold ? fold : undefined} />}
        <View style={{ alignItems: "flex-end", gap: 2 }}>
          {pinned && <Icon name="pin" size={16} color={c.skyInk} />}
          <Text size="xs" tone="inkMute">{ageOf(thread.updatedAt, now, t)}</Text>
        </View>
      </Pressable>
    </Swipeable>
  );
}
