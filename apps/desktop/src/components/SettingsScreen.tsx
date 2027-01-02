import { AgentMark } from "./AgentMark.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type FormEvent, type ReactNode, type SVGProps } from "react";
import { cx } from "@yume/ui";
import { EXECUTION_MODES, type ProviderInfo } from "@yume/protocol";
import { LOCALES, setLocale, useLocale, useT } from "../i18n/index.ts";
import { isTauri, saveConnection } from "../lib/connection.ts";
import { isServedApp } from "../lib/served-app.ts";
import { copyText } from "../lib/clipboard.ts";
import { pickFolder } from "../lib/folder-picker.ts";
import { kbd } from "../lib/kbd.ts";
import { displayPath } from "../lib/paths.ts";
import { usePhone } from "../lib/phone.ts";
import { checkForUpdates, installUpdate, selectChannel, updateChannel, useAppUpdate } from "../lib/updater.ts";
import { APP_VERSION, RELEASES } from "../lib/whats-new.ts";
import { call, openConnect, openDen, openMcp, openScreen, setChatBackground, setEnterQueues, setShowMoonPhase, showContributors, showWhatsNew, updateSettings, useApp, useHere, type SettingsPane } from "../state/store.ts";
import { effortLabel } from "./EffortPicker.tsx";
import { IconAgents, IconCheck, IconChevron, IconContributor, IconCopy, IconFolder, IconHome, IconInfo, IconKeyboard, IconNote, IconPlug, IconSettings, IconSparkle, IconSun } from "./icons.tsx";
import { AppShotSetting } from "./AppShot.tsx";
import { DictationSetting } from "./Dictation.tsx";
import { Modal, Row, Section, SoftButton, Toggle } from "./Modal.tsx";
import { canBeFixed, CheckProviders, providerSetup } from "./NoAgent.tsx";
import { PhonePairing } from "./PhonePairing.tsx";
import { Popover } from "./Popover.tsx";
import { DaemonStatus } from "./DaemonStatus.tsx";
import { Skills } from "./Skills.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { SavedPrompts } from "./SavedPrompts.tsx";
import { onRadioKey, Segmented } from "./Segmented.tsx";
import { ShortcutList } from "./ShortcutsOverlay.tsx";
import { SkyChoices } from "./SkyChoices.tsx";
import { T3Import } from "./T3Import.tsx";

const close = () => openScreen(null);

/** Levels offered as a default: each model then uses the closest one it accepts. */
const DEFAULT_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

interface Pane {
  id: SettingsPane;
  label: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  content: ReactNode;
}

/**
 * Settings: short rows, one control each, a pane at a time. A phone has them all in one page.
 * Daemon settings apply to every device using this daemon.
 */
export function SettingsScreen() {
  const t = useT();
  const phone = usePhone();
  const asked = useApp((s) => s.settingsPane);
  const keepsPrompts = useApp((s) => Boolean(s.settings?.prompts));
  const [current, setCurrent] = useState<SettingsPane>(asked ?? "general");
  // A prompt being written: closing asks first.
  const [dirty, setDirty] = useState(false);

  const panes: Pane[] = [
    { id: "general", label: t.settings.general, Icon: IconSettings, content: <General /> },
    { id: "appearance", label: t.settings.appearance, Icon: IconSun, content: <Appearance /> },
    { id: "agents", label: t.settings.agents, Icon: IconAgents, content: <Agents /> },
  ];
  if (keepsPrompts) panes.push({ id: "prompts", label: isServedApp() ? t.prompts.title : t.prompts.withSkills, Icon: IconNote, content: <>{!isServedApp() && <Skills />}<SavedPrompts onDirty={setDirty} /></> });
  if (!phone) panes.push({ id: "shortcuts", label: t.shortcuts.title, Icon: IconKeyboard, content: <Shortcuts /> });
  panes.push(
    { id: "connection", label: t.settings.connection, Icon: IconPlug, content: <Connection /> },
    { id: "about", label: t.settings.about, Icon: IconInfo, content: <About /> },
  );

  // Back to the top of the pane; on a phone, down to the one asked for.
  useLayoutEffect(() => {
    document.getElementById(`settings-${current}`)?.scrollIntoView();
  }, [current]);

  return (
    <Modal title={t.settings.title} onClose={close} width={960} dirty={dirty} nav={!phone && <PaneList panes={panes} current={current} onChange={setCurrent} />}>
      {/* The hidden ones stay: a prompt being written survives a look at another pane. */}
      <div className="space-y-6">
        {panes.map(({ id, content }) => (
          <div
            key={id}
            id={`settings-${id}`}
            role={phone ? undefined : "tabpanel"}
            aria-labelledby={phone ? undefined : `settings-tab-${id}`}
            hidden={!phone && id !== current}
            // The list on the left already gives the name of the first group.
            className={cx("scroll-mt-6 space-y-6", !phone && "[&>section:first-child>h2]:sr-only")}
          >
            {content}
          </div>
        ))}
      </div>
    </Modal>
  );
}

function PaneList({ panes, current, onChange }: { panes: Pane[]; current: SettingsPane; onChange: (id: SettingsPane) => void }) {
  const t = useT();
  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-label={t.settings.title}
      onKeyDown={(e) =>
        onRadioKey(
          e,
          panes.map((p) => p.id),
          current,
          onChange,
        )
      }
      className="w-56 shrink-0 space-y-0.5 overflow-y-auto border-r border-cloud-line bg-cloud-warm p-3"
    >
      {panes.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`settings-tab-${id}`}
          aria-selected={id === current}
          aria-controls={`settings-${id}`}
          tabIndex={id === current ? 0 : -1}
          data-radio={id}
          onClick={() => onChange(id)}
          className={cx(
            "yume-item flex min-h-9 w-full items-center gap-2.5 rounded-item px-2.5 py-2 text-left text-sm font-medium",
            id === current ? "bg-cloud-line text-ink" : "text-ink-soft hover:bg-cloud-line/60 hover:text-ink",
          )}
        >
          <Icon width={17} height={17} className="shrink-0" />
          <span className="min-w-0 text-balance wrap-anywhere">{label}</span>
        </button>
      ))}
    </div>
  );
}

const fieldClass =
  "rounded-chip border border-cloud-line bg-cloud px-2.5 py-1.5 text-sm text-ink outline-none focus-visible:border-sky focus-visible:ring-2 focus-visible:ring-glow";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Saves a settings change; a refusal shows under the section instead of vanishing. */
function useSave() {
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Parameters<typeof updateSettings>[0]) => {
    setError(null);
    updateSettings(patch).catch((e: unknown) => setError(errorText(e)));
  };
  return { error, save };
}

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="py-2 text-xs text-ember-ink [overflow-wrap:anywhere]">
      {error}
    </p>
  );
}

/** One choice among a few, each with its short explanation: a chip opening a list (the composer's pickers). */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; icon?: ReactNode; hint?: string }[]; onChange: (id: T) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.id === value) ?? options[0];
  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ""}`}
        className={cx("yume-press flex h-8 items-center gap-1.5 rounded-chip px-2.5 text-sm font-medium text-ink ring-1 ring-cloud-shade hover:bg-cloud-line", open && "bg-cloud-line")}
      >
        {current?.icon}{current?.label}
        <IconChevron width={14} height={14} className={cx("text-ink-mute transition-transform", open && "rotate-180")} />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={260} prefer="down" align="end" label={label}>
        <p className="px-4 pt-3 pb-1 text-xs font-semibold text-ink-mute">{label}</p>
        <div className="p-1.5 pt-0" role="listbox" aria-label={label}>
          {options.map((o) => {
            const checked = o.id === value;
            return (
              <button
                key={o.id}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                }}
                className={cx(
                  "yume-item flex w-full items-center gap-3 rounded-item px-2.5 py-2 text-left",
                  checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{o.icon} {o.label}</span>
                  {o.hint && <span className={cx("block text-xs", checked ? "text-white/85" : "text-ink-mute")}>{o.hint}</span>}
                </span>
                {checked && <IconCheck width={16} height={16} className="shrink-0" />}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}

/** Copy button for a command, with a short check once copied. */
function CopyCommand({ command, label }: { command: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void copyText(command).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
      title={command}
      aria-label={`${label}: ${command}`}
      className="yume-press flex h-7 max-w-72 items-center gap-1.5 rounded-chip bg-cloud-line/70 px-2 font-mono text-2xs text-ink-soft hover:bg-cloud-line hover:text-ink"
    >
      <span className="min-w-0 truncate">{command}</span>
      {copied ? <IconCheck width={14} height={14} className="shrink-0 text-leaf-ink" /> : <IconCopy width={14} height={14} className="shrink-0" />}
    </button>
  );
}

function General() {
  const t = useT();
  const locale = useLocale();
  return (
    <>
      <Section title={t.settings.general}>
        <Row label={t.settings.language}>
          <Segmented
            label={t.settings.language}
            value={locale}
            options={LOCALES.map((l) => ({ id: l.id, label: l.label }))}
            onChange={setLocale}
          />
        </Row>
        <ChatsFolder />
        <DictationSetting />
      </Section>
      <T3Import />
      <Beta />
    </>
  );
}

function Appearance() {
  const t = useT();
  const chatBackground = useApp((s) => s.chatBackground);
  const showMoonPhase = useApp((s) => s.showMoonPhase);
  const theme = useApp((s) => s.theme);
  return (
    <Section title={t.settings.appearance}>
      <Row label={t.themes.sky}>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm text-ink-soft phone:hidden">{t.themes[theme]}</span>
          <SkyChoices />
        </div>
      </Row>
      <Row label={t.settings.chatBackground} hint={t.settings.chatBackgroundHint}>
        <Segmented
          label={t.settings.chatBackground}
          value={chatBackground}
          options={[
            { id: "solid", label: t.settings.solidColor },
            { id: "sky", label: t.settings.themeSky },
          ]}
          onChange={setChatBackground}
        />
      </Row>
      <Row label={t.moon.widget}>
        <Toggle checked={showMoonPhase} onChange={setShowMoonPhase} label={t.moon.widget} />
      </Row>
    </Section>
  );
}

function versionOf(p: ProviderInfo) {
  if (p.availability.state !== "ready") return null;
  return p.availability.version?.split(/\s+/).find((w) => /\d/.test(w)) ?? null;
}

function Agents() {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const settings = useApp((s) => s.settings);
  const { error, save } = useSave();
  const [open, setOpen] = useState<boolean | null>(null);
  const others = providers.filter((p) => p.availability.state === "missing" || p.availability.state === "planned");
  const installed = providers.filter((p) => !others.includes(p));
  const unfolded = open ?? !installed.length;
  const enabledIds = providers.filter((p) => p.enabled !== false).map((p) => p.id);

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...enabledIds, id] : enabledIds.filter((x) => x !== id);
    // Every provider enabled: store "all" so agents added later show up too.
    save({ enabledProviders: next.length === providers.length ? null : next });
  };
  const switchOf = (p: ProviderInfo) => {
    const isLast = p.enabled !== false && enabledIds.length === 1;
    return <Toggle checked={p.enabled !== false} disabled={isLast || !settings} onChange={(on) => toggle(p.id, on)} label={t.settings.showAgent(p.label)} />;
  };

  return (
    <>
      <Section title={t.settings.agents}>
        {settings?.crossProvider !== undefined && (
          <Row label={t.settings.crossProvider} hint={t.settings.crossProviderHint}>
            <Toggle checked={settings.crossProvider} onChange={(on) => save({ crossProvider: on })} label={t.settings.crossProvider} />
          </Row>
        )}
        {installed.map((p) => {
          const setup = providerSetup(p.availability, t);
          return (
            <Row key={p.id} label={<><AgentMark id={p.id} /> {p.label}</>} hint={setup ? setup.hint ?? setup.title : versionOf(p) ?? t.models.ready}>
              {setup?.command && <CopyCommand command={setup.command} label={t.models.copyCommand} />}
              {switchOf(p)}
            </Row>
          );
        })}
        {others.length > 0 && (
          <button type="button" aria-expanded={unfolded} onClick={() => setOpen(!unfolded)} className="group flex min-h-12 w-full items-center gap-4 py-2.5 text-left">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-ink">{t.models.notInstalled}</span>
              {!unfolded && <span className="block truncate text-xs text-ink-mute">{others.map((p) => p.label).join(", ")}</span>}
            </span>
            <IconChevron width={16} height={16} className={cx("mr-3 shrink-0 text-ink-mute transition-transform group-hover:text-ink", unfolded && "rotate-180")} />
          </button>
        )}
        {unfolded &&
          others.map((p) => (
            <Row key={p.id} label={<><AgentMark id={p.id} /> {p.label}</>}>
              {p.availability.state === "missing" && p.availability.installHint && <CopyCommand command={p.availability.installHint} label={t.models.copyCommand} />}
              {switchOf(p)}
            </Row>
          ))}
        {(unfolded || installed.some((p) => canBeFixed(p.availability))) && (
          <div className="-ml-2.5 py-1.5">
            <CheckProviders />
          </div>
        )}
        <ErrorLine error={error} />
      </Section>
      <NewThreads />
      <Context />
    </>
  );
}

/** What a new thread starts with. */
function NewThreads() {
  const phone = usePhone();
  const t = useT();
  const providers = useApp((s) => s.providers);
  const settings = useApp((s) => s.settings);
  const { error, save } = useSave();
  if (!settings) return null;
  const choices = providers.filter((p) => p.enabled !== false && p.availability.state === "ready");
  return (
    <Section title={t.settings.newThreads}>
      {!phone && <Row label={t.settings.agent} hint={settings.defaultProviderId ? undefined : t.settings.autoAgentHint}>
        <Choice
          label={t.settings.agent}
          value={settings.defaultProviderId ?? ""}
          options={[{ id: "", label: t.settings.auto, hint: t.settings.autoAgentHint }, ...choices.map((p) => ({ id: p.id, label: p.label, icon: <AgentMark id={p.id} /> }))]}
          onChange={(id) => save({ defaultProviderId: id || null })}
        />
      </Row>}
      {choices.length > 0 && (
        <Row label={t.models.picker}>
          <ModelPicker providers={choices}
            value={(phone && settings.mobileModel) || { providerId: settings.defaultProviderId ?? choices[0]!.id, model: settings.defaultModelId ?? null }}
            onChange={({ providerId, model }) => save(phone
              ? { mobileModel: model ? { providerId, model } : null }
              : { defaultProviderId: providerId, defaultModelId: model })} />
        </Row>
      )}
      <Row label={t.effort.label} hint={t.settings.defaultEffortHint}>
        <Choice
          label={t.effort.label}
          value={settings.defaultEffort ?? ""}
          options={[{ id: "", label: t.effort.auto, hint: t.effort.autoHint }, ...DEFAULT_EFFORTS.map((level) => ({ id: level, label: effortLabel(level, t) }))]}
          onChange={(level) => save({ defaultEffort: level || null })}
        />
      </Row>
      <Row label={t.modes.label}>
        <Segmented
          label={t.modes.label}
          value={settings.defaultMode}
          options={EXECUTION_MODES.map((mode) => ({ id: mode, label: t.modes[mode].label, title: t.modes[mode].hint }))}
          onChange={(mode) => save({ defaultMode: mode })}
        />
      </Row>
      <ErrorLine error={error} />
    </Section>
  );
}

function Context() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const { error, save } = useSave();
  if (!settings) return null;
  return (
    <Section title={t.context.label}>
      <Row label={t.settings.shareContext} hint={t.settings.shareContextHint}>
        <Toggle checked={settings.shareContext !== false} onChange={(on) => save({ shareContext: on })} label={t.settings.shareContext} />
      </Row>
      <Row label={t.settings.replySuggestions} hint={t.settings.replySuggestionsHint}>
        <Toggle checked={settings.replySuggestions !== false} onChange={(on) => save({ replySuggestions: on })} label={t.settings.replySuggestions} />
      </Row>
      <Row label={t.context.auto} hint={t.settings.autoCompactHint}>
        <Toggle checked={settings.autoCompact !== false} onChange={(on) => save({ autoCompact: on })} label={t.context.auto} />
      </Row>
      <ErrorLine error={error} />
    </Section>
  );
}

/** Where the threads outside any project run. */
function ChatsFolder() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const canBrowse = useHere() && isTauri();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const current = settings?.scratchDir ?? null;

  useEffect(() => setValue(current ? displayPath(current, homeDir) : ""), [current, homeDir]);
  if (!settings) return null;

  const save = async (dir: string | null) => {
    setError(null);
    try {
      await updateSettings({ scratchDir: dir });
    } catch (e) {
      setError(errorText(e));
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(value.trim() ? value.trim() : null);
  };
  const dirty = value.trim() !== (current ? displayPath(current, homeDir) : "");
  const browse = async () => {
    try {
      const picked = await pickFolder(t.settings.chooseFolder, current ?? homeDir ?? undefined);
      if (picked) await save(picked);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <Row wide label={t.settings.folder} hint={t.settings.folderHint}>
        <form onSubmit={submit} className="flex items-center gap-2 phone:w-full">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              // Escape puts the saved folder back, and stays in the field.
              if (e.key !== "Escape" || !dirty) return;
              e.preventDefault();
              e.stopPropagation();
              setValue(current ? displayPath(current, homeDir) : "");
            }}
            placeholder={t.settings.home}
            aria-label={t.settings.folder}
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            className={cx(fieldClass, "w-56 font-mono text-xs phone:min-w-0 phone:flex-1", error && "border-ember")}
          />
          {canBrowse && !dirty && (
            <SoftButton onClick={() => void browse()} title={t.settings.chooseFolder}>
              <IconFolder width={16} height={16} />
              {t.settings.browse}
            </SoftButton>
          )}
          {dirty && (
            <button type="submit" className="rounded-chip bg-sky px-2.5 py-1.5 text-sm font-medium text-white">
              {t.common.save}
            </button>
          )}
          {current && !dirty && (
            <SoftButton onClick={() => void save(null)} title={t.settings.useHome}>
              <IconHome width={16} height={16} />
            </SoftButton>
          )}
        </form>
      </Row>
      <ErrorLine error={error} />
    </>
  );
}

function Shortcuts() {
  const t = useT();
  const enterQueues = useApp((s) => s.enterQueues);
  const primary = enterQueues ? t.composer.queueHint : t.composer.steerHint;
  const alternate = enterQueues ? t.composer.steer : t.composer.queue;
  return (
    <>
      <Section title={t.shortcuts.title}>
        <Row label={t.shortcuts.duringReply} hint={`${primary}. ${kbd("Mod+Enter")} · ${alternate}`}>
          <Segmented
            label={t.shortcuts.duringReply}
            value={enterQueues ? "queue" : "steer"}
            options={[
              { id: "steer", label: t.composer.steer, title: t.composer.steerHint },
              { id: "queue", label: t.composer.queue, title: t.composer.queueHint },
            ]}
            onChange={(choice) => setEnterQueues(choice === "queue")}
          />
        </Row>
        {isTauri() && <AppShotSetting />}
      </Section>
      <ShortcutList />
    </>
  );
}

function Gateway() {
  const threadId = useApp((s) => s.activeThreadId);
  const here = useHere();
  if (!here || isServedApp() || !threadId) return null;
  return <TaskGateway key={threadId} threadId={threadId} />;
}

function TaskGateway({ threadId }: { threadId: string }) {
  const t = useT();
  const [access, setAccess] = useState<{ origin: string; code: string | null } | null>(null);
  const [busy, lock] = useState(false);
  const [error, fail] = useState(false);
  useEffect(() => {
    void call("gateway.task", { threadId, action: "status" }).then(setAccess, () => {});
  }, [threadId]);
  useEffect(() => {
    if (!access?.code) return;
    const timer = setTimeout(() => setAccess({ ...access, code: null }), Number(access.code.split(".")[1]) - Date.now());
    return () => clearTimeout(timer);
  }, [access]);
  if (!access) return null;
  async function manage(action: "pair" | "revoke") {
    lock(true);
    fail(false);
    try {
      setAccess(await call("gateway.task", { threadId, action }));
    } catch {
      fail(true);
      // The daemon forgets a revoked code even when the vault did not answer.
      await call("gateway.task", { threadId, action: "status" }).then(setAccess, () => {});
    } finally {
      lock(false);
    }
  }
  return (
    <div className="border-t border-cloud-line py-2">
      <Row label="OpenAI · gateway_chat" hint={access.origin}>
        <SoftButton disabled={busy} onClick={() => manage(access.code ? "revoke" : "pair")}>
          {access.code ? t.settings.revokeGrant : t.settings.pairGrant}
        </SoftButton>
      </Row>
      {access.code && <>
        <p className="text-xs text-ink-mute">{t.settings.grantHelp}</p>
        <button type="button" className="my-2 w-full rounded-chip bg-cloud-line p-2 text-left font-mono text-xs break-all"
          onClick={() => void copyText(access.code!)}>{access.code}</button>
      </>}
      {error && <p role="alert" className="text-sm text-ember">{t.settings.grantError}</p>}
    </div>
  );
}

function Connection() {
  const t = useT();
  const connection = useApp((s) => s.connection);
  const daemon = connection.state === "open" ? connection.daemon : null;
  return (
    <Section title={t.settings.connection}>
      <Row
        label={<DaemonStatus />}
        hint={daemon ? t.settings.service(daemon.version) : undefined}
      >
        <SoftButton
          onClick={() => {
            close();
            openConnect();
          }}
        >
          {t.settings.switch}
        </SoftButton>
      </Row>
      <Row label={t.settings.mcp} hint={t.settings.mcpHint}>
        <SoftButton onClick={() => openMcp()}>
          <IconPlug width={16} height={16} />
          {t.settings.open}
        </SoftButton>
      </Row>
      <Gateway />
      <Phone />
    </Section>
  );
}

/** On the computer: give a phone access. In the served app: give it up. */
function Phone() {
  const t = useT();
  const served = isServedApp();
  const pairs = useApp((s) => s.daemon?.web || s.daemon?.devices);
  const [open, setOpen] = useState(false);
  if (!served && !pairs) return null;
  return (
    <>
      {served ? (
        <Row label={t.phone.thisDevice} hint={t.phone.unpairHint}>
          <SoftButton
            onClick={() => {
              saveConnection(null);
              window.location.reload();
            }}
          >
            {t.phone.unpair}
          </SoftButton>
        </Row>
      ) : (
        <Row label={t.phone.pair} hint={t.phone.pairHint}>
          <SoftButton onClick={() => setOpen(true)}>{t.settings.open}</SoftButton>
        </Row>
      )}
      {open && <PhonePairing onClose={() => setOpen(false)} />}
    </>
  );
}

function Beta() {
  const t = useT();
  const { error, save } = useSave();
  // Undefined on a service older than the Bakus.
  const bakus = useApp((s) => s.settings?.bakus);
  return (
    <Section title={t.settings.beta}>
      <Row label={t.baku.title} hint={t.baku.settingHint}>
        {bakus && (
          <SoftButton
            onClick={() => {
              close();
              openDen();
            }}
          >
            {t.settings.open}
          </SoftButton>
        )}
        <Toggle label={t.baku.title} checked={Boolean(bakus)} disabled={bakus === undefined} onChange={(on) => save({ bakus: on })} />
      </Row>
      <ErrorLine error={error} />
    </Section>
  );
}

function About() {
  const t = useT();
  const update = useAppUpdate();
  const running = useApp((s) => s.threads.filter((x) => x.status === "running").length);
  const status =
    update.kind === "unsupported"
      ? t.settings.desktopOnly
      : update.kind === "checking"
        ? t.settings.checking
        : update.kind === "current"
          ? t.settings.upToDate
          : update.kind === "available" || update.kind === "installing" || update.kind === "failed"
            ? t.settings.available(update.version) + (running ? `. ${t.update.stops(running)}` : "")
            : update.kind === "error"
              ? t.settings.checkFailedWith(update.error)
              : null;
  // The full error stays readable on hover, the row shows one line.
  const failure = update.kind === "error" || update.kind === "failed" ? update.error : undefined;

  return (
    <Section title={t.settings.about}>
      {update.kind !== "unsupported" && (
        <Row label={t.settings.channel} hint={t.settings.nightlyHint}>
          <Segmented<"stable" | "nightly">
            label={t.settings.channel}
            value={updateChannel()}
            options={([
              { id: "stable", label: t.settings.stableChannel },
              { id: "nightly", label: "Nightly" },
            ] as const).map((option) => ({ ...option, disabled: update.kind === "checking" || update.kind === "installing" }))}
            onChange={selectChannel}
          />
        </Row>
      )}
      <Row label={`Yume ${APP_VERSION}`} hint={status && <span title={failure}>{update.kind === "failed" ? t.settings.installFailed(update.version, update.error) : status}</span>}>
        {update.kind === "available" || update.kind === "failed" ? (
          <button type="button" onClick={() => void installUpdate()} className="rounded-chip bg-sky px-2.5 py-1.5 text-sm font-medium text-white">
            {t.update.update}
          </button>
        ) : (
          <SoftButton onClick={() => void checkForUpdates()} disabled={update.kind === "unsupported" || update.kind === "checking" || update.kind === "installing"}>
            {update.kind === "error" ? t.common.retry : t.settings.check}
          </SoftButton>
        )}
      </Row>
      <Row label={t.whatsNew.title}>
        <SoftButton onClick={() => showWhatsNew([RELEASES[0]])}>
          <IconSparkle width={16} height={16} />
          {t.settings.open}
        </SoftButton>
      </Row>
      <Row label={t.settings.contributors}>
        <SoftButton onClick={() => showContributors()}>
          <IconContributor width={16} height={16} />
          {t.settings.open}
        </SoftButton>
      </Row>
    </Section>
  );
}
