import { AgentMark } from "../src/ui/AgentMark.tsx";
import { useState, type ReactNode } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { effectiveEffort, EXECUTION_MODES, type ProviderInfo } from "@yume/protocol";
import { pickerModel, pickerModels } from "@yume/desktop/src/lib/models.ts";
import { favoriteEntries } from "@yume/desktop/src/lib/favorites.ts";
import { t } from "../src/i18n/index.ts";
import { choiceOf, modelOf, type Choice } from "../src/lib/choices.ts";
import { useColors } from "../src/ui/theme.tsx";
import { call, choose, errorText, set, useApp } from "../src/state/store.ts";
import { Card, ErrorNote, Row, tap, useOnce } from "../src/ui/kit.tsx";

type What = "defaultModel" | "model" | "effort" | "mode" | "project" | "workspace";

/** Sheet of a choice for a thread, or for the next one. */
export default function Choose() {
  const { what, threadId } = useLocalSearchParams<{ what: What; threadId?: string }>();
  const router = useRouter();
  const thread = useApp((s) => s.threads.find((x) => x.id === threadId));
  const next = useApp((s) => s.next);
  const [error, setError] = useState<string | null>(null);
  const once = useOnce();
  const saved = useApp((s) => s.settings?.mobileModel);
  const choice = what === "defaultModel" ? { ...next, providerId: saved?.providerId ?? null, model: saved?.model ?? null } : choiceOf(thread, next);

  const pick = (patch: Partial<Choice>) =>
    void once(async () => {
      tap();
      setError(null);
      try {
        if (what === "defaultModel") {
          const { providerId, model } = patch;
          const settings = await call("settings.update", { mobileModel: providerId && model ? { providerId, model } : null });
          set({ settings });
          await choose(null, settings.mobileModel ?? { providerId: settings.defaultProviderId ?? next.providerId, model: settings.defaultModelId ?? null });
        } else await choose(threadId ?? null, patch);
        router.back();
      } catch (e) {
        setError(errorText(e));
      }
    });

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 28, gap: 18 }}>
      {error && <ErrorNote text={error} />}
      {what === "defaultModel" && <Card title={t.settings.newThreads}><Row title={t.settings.auto} selected={!saved} onPress={() => pick({})} /></Card>}
      {(what === "defaultModel" || what === "model") && <Models defaults={what === "defaultModel"} choice={choice} onPick={pick} />}
      {what === "effort" && <Efforts choice={choice} onPick={pick} />}
      {what === "mode" && (
        <Card title={t.modes.label}>
          {EXECUTION_MODES.map((mode) => (
            <Row key={mode} title={t.modes[mode].label} hint={t.modes[mode].hint} selected={choice.mode === mode} onPress={() => pick({ mode })} />
          ))}
        </Card>
      )}
      {what === "project" && <Projects />}
      {what === "workspace" && <Workspace />}
    </ScrollView>
  );
}

function Models({ defaults, choice, onPick }: { defaults: boolean; choice: Choice; onPick: (patch: Partial<Choice>) => void }) {
  const providers = useApp((s) => s.providers);
  const [query, search] = useState("");
  const colors = useColors();
  const favorites = useApp((s) => s.settings?.favoriteModels);
  const shown = providers.filter((p) => p.enabled && p.availability.state === "ready");
  const results = shown.map((p) => ({ ...p, models: pickerModels(p.models).filter((m) =>
    (!defaults || m.id) && [p.label, m.label, m.id, m.resolved].join(" ").toLowerCase().includes(query.trim().toLowerCase())) }))
    .filter((p) => p.models.length || (!defaults && !query));
  const { provider: current } = modelOf(providers, choice);
  const selected = current && pickerModel(current.models, choice.model ?? current.defaultModel ?? "");
  const line = (provider: ProviderInfo, id: string, label: string, hint?: string): ReactNode => (
    <Row left={<AgentMark id={provider.id} />} key={`${provider.id}:${id}`} title={label} hint={hint} selected={provider.id === current?.id && id === (selected?.id ?? choice.model ?? "")} onPress={() => onPick({ providerId: provider.id, model: provider.models.find((m) => m.id === id)?.resolved || id || null })} />
  );
  const pinned = favoriteEntries(favorites ?? [], shown)
    .filter(({ model }) => model.id)
    .map(({ provider, model }) => line(provider, model.id, model.label, provider.label));
  return (
    <View style={{ gap: 18 }}>
      <TextInput autoCapitalize="none" autoCorrect={false} value={query} placeholder={t.sidebar.search} placeholderTextColor={colors.inkMute} onChangeText={search}
        style={{ padding: 12, borderRadius: 12, color: colors.ink, backgroundColor: colors.cloud }} />
      {!query && pinned.length > 0 && <Card title={t.models.favorites}>{pinned}</Card>}
      {!results.length && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(query.trim()) &&
        <Card title={t.models.picker}>{shown.map((p) => line(p, query.trim(), p.label, "+ " + query.trim()))}</Card>}
      {results.map((p) => (
        <Card key={p.id} title={p.label}>
          {p.models.length ? p.models.map((m) => line(p, m.id, m.id ? m.label : m.resolved || t.welcome.configured, m.resolved || m.id || m.hint)) : line(p, "", t.welcome.configured)}
        </Card>
      ))}
    </View>
  );
}

function Efforts({ choice, onPick }: { choice: Choice; onPick: (patch: Partial<Choice>) => void }) {
  const providers = useApp((s) => s.providers);
  const efforts = modelOf(providers, choice).model?.efforts ?? [];
  const current = effectiveEffort(choice.effort, efforts);
  return (
    <Card title={t.effort.label} note={t.effort.hint}>
      <Row title={t.effort.auto} hint={t.effort.autoHint} selected={current === null} onPress={() => onPick({ effort: null })} />
      {efforts.map((effort) => (
        <Row key={effort} title={t.effort.levels[effort] ?? effort} selected={current === effort} onPress={() => onPick({ effort })} />
      ))}
    </Card>
  );
}

function Projects() {
  const router = useRouter();
  const projects = useApp((s) => s.projects);
  const current = useApp((s) => s.next.projectId);
  const pick = (projectId: string | null) => {
    tap();
    set((s) => ({ projectPicked: true, next: { ...s.next, projectId } }));
    router.back();
  };
  return (
    <Card title={t.welcome.target}>
      <Row icon="home" title={t.welcome.noProject} selected={current === null} onPress={() => pick(null)} />
      {projects
        .filter((p) => !p.scratch)
        .map((p) => (
          <Row key={p.id} icon="folder" title={p.name} hint={p.path} selected={current === p.id} onPress={() => pick(p.id)} />
        ))}
    </Card>
  );
}

function Workspace() {
  const router = useRouter();
  const current = useApp((s) => s.next.worktree);
  const line = (worktree: boolean, title: string, hint: string) => (
    <Row
      icon={worktree ? "branch" : "folder"}
      title={title}
      hint={hint}
      selected={current === worktree}
      onPress={() => {
        tap();
        set((s) => ({ next: { ...s.next, worktree } }));
        router.back();
      }}
    />
  );
  return (
    <Card title={t.composer.workspace}>
      {line(false, t.composer.projectFolder, t.composer.localHint)}
      {line(true, t.composer.isolatedBranch, t.composer.worktreeHint)}
    </Card>
  );
}
