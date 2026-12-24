import { useEffect, useRef, useState, type FormEvent } from "react";
import { cx } from "@yume/ui";
import { EXECUTION_MODES, type ProviderInfo } from "@yume/protocol";
import { LOCALES, setLocale, useLocale, useT } from "../i18n/index.ts";
import { isTauri, saveConnection } from "../lib/connection.ts";
import { isServedApp } from "../lib/served-app.ts";
import { copyText } from "../lib/clipboard.ts";
import { canPickFolder, pickFolder } from "../lib/folder-picker.ts";
import { kbd } from "../lib/kbd.ts";
import { displayPath } from "../lib/paths.ts";
import { groupedShortcuts } from "../lib/shortcuts.ts";
import { prefersReducedMotion } from "../lib/presence.ts";
import { checkForUpdates, installUpdate, useAppUpdate } from "../lib/updater.ts";
import { APP_VERSION, RELEASES } from "../lib/whats-new.ts";
import { openConnect, openDen, openMcp, openScreen, showWhatsNew, updateSettings, useApp } from "../state/store.ts";
import { effortLabel } from "./EffortPicker.tsx";
import { IconCheck, IconChevron, IconCopy, IconFolder, IconHome, IconPlug, IconSparkle } from "./icons.tsx";
import { AppShotSetting } from "./AppShot.tsx";
import { DictationSetting } from "./Dictation.tsx";
import { Modal, Row, Section, SoftButton, Toggle } from "./Modal.tsx";
import { CheckProviders, providerSetup } from "./NoAgent.tsx";
import { PhonePairing } from "./PhonePairing.tsx";
import { Popover } from "./Popover.tsx";
import { SavedPrompts } from "./SavedPrompts.tsx";
import { Segmented } from "./Segmented.tsx";
import { SkyChoices } from "./SkyChoices.tsx";
import { T3Import } from "./T3Import.tsx";

const close = () => openScreen(null);

/** Levels offered as a default: each model then uses the closest one it accepts. */
const DEFAULT_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** Settings: short rows, one control each. Daemon settings apply to every device using this daemon. */
export function SettingsScreen() {
  const t = useT();
  const section = useApp((s) => s.screenSection);
  // A prompt being written: closing asks first.
  const [dirty, setDirty] = useState(false);

  // Opened for a given section ("Manage agents" in the model picker): bring it into view.
  useEffect(() => {
    if (!section) return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-section="${section}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      el.classList.add("yume-flash");
      setTimeout(() => el.classList.remove("yume-flash"), 1400);
    });
    return () => cancelAnimationFrame(frame);
  }, [section]);

  return (
    <Modal title={t.settings.title} onClose={close} dirty={dirty}>
      <div className="space-y-6">
        <General />
        <Agents />
        <NoProject />
        <SavedPrompts onDirty={setDirty} />
        <Shortcuts />
        <T3Import />
        <Connection />
        <Phone />
        <Beta />
        <About />
      </div>
    </Modal>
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
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; hint?: string }[]; onChange: (id: T) => void }) {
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
        {current?.label}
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
                  <span className="block text-sm font-medium">{o.label}</span>
                  {o.hint && <span className={cx("block text-xs", checked ? "text-white/75" : "text-ink-mute")}>{o.hint}</span>}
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
      className="yume-press flex h-7 max-w-56 items-center gap-1.5 rounded-chip bg-cloud-line/70 px-2 font-mono text-2xs text-ink-soft hover:bg-cloud-line hover:text-ink"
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
    <Section title={t.settings.general}>
      <Row label={t.settings.language}>
        <Segmented
          label={t.settings.language}
          value={locale}
          options={LOCALES.map((l) => ({ id: l.id, label: l.label }))}
          onChange={setLocale}
        />
      </Row>
      <Row label={t.themes.sky}>
        <SkyChoices />
      </Row>
      <DictationSetting />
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
  const enabledIds = providers.filter((p) => p.enabled !== false).map((p) => p.id);
  const choices = providers.filter((p) => p.enabled !== false && p.availability.state === "ready");

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...enabledIds, id] : enabledIds.filter((x) => x !== id);
    // Every provider enabled: store "all" so agents added later show up too.
    save({ enabledProviders: next.length === providers.length ? null : next });
  };

  return (
    <Section title={t.settings.agents} id="agents">
      {providers.map((p) => {
        const ready = p.availability.state === "ready";
        const setup = providerSetup(p.availability, t);
        const isLast = p.enabled !== false && enabledIds.length === 1;
        return (
          <Row key={p.id} label={p.label} hint={setup ? setup.hint ?? setup.title : versionOf(p) ?? t.models.ready}>
            {setup?.command && <CopyCommand command={setup.command} label={t.models.copyCommand} />}
            <span className={cx("size-2 rounded-full", ready ? "bg-leaf" : "bg-cloud-shade")} aria-hidden />
            <Toggle checked={p.enabled !== false} disabled={isLast || !settings} onChange={(on) => toggle(p.id, on)} label={t.settings.showAgent(p.label)} />
          </Row>
        );
      })}
      {providers.some((p) => p.availability.state === "auth-required") && <CheckProviders />}
      {settings && (
        <>
          <Row label={t.settings.defaultAgent} hint={settings.defaultProviderId ? undefined : t.settings.autoAgentHint}>
            <Choice
              label={t.settings.defaultAgent}
              value={settings.defaultProviderId ?? ""}
              options={[{ id: "", label: t.settings.auto, hint: t.settings.autoAgentHint }, ...choices.map((p) => ({ id: p.id, label: p.label }))]}
              onChange={(id) => save({ defaultProviderId: id || null })}
            />
          </Row>
          <Row label={t.settings.defaultMode}>
            <Segmented
              label={t.settings.defaultMode}
              value={settings.defaultMode}
              options={EXECUTION_MODES.map((mode) => ({ id: mode, label: t.modes[mode].label, title: t.modes[mode].hint }))}
              onChange={(mode) => save({ defaultMode: mode })}
            />
          </Row>
          <Row label={t.settings.defaultEffort} hint={t.settings.defaultEffortHint}>
            <Choice
              label={t.effort.label}
              value={settings.defaultEffort ?? ""}
              options={[{ id: "", label: t.effort.auto, hint: t.effort.autoHint }, ...DEFAULT_EFFORTS.map((level) => ({ id: level, label: effortLabel(level, t) }))]}
              onChange={(level) => save({ defaultEffort: level || null })}
            />
          </Row>
          <Row label={t.settings.shareContext} hint={t.settings.shareContextHint}>
            <Toggle checked={settings.shareContext !== false} onChange={(on) => save({ shareContext: on })} label={t.settings.shareContext} />
          </Row>
          <Row label={t.context.auto} hint={t.settings.autoCompactHint}>
            <Toggle checked={settings.autoCompact !== false} onChange={(on) => save({ autoCompact: on })} label={t.context.auto} />
          </Row>
        </>
      )}
      <ErrorLine error={error} />
    </Section>
  );
}

function NoProject() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const canBrowse = canPickFolder(useApp((s) => s.target?.url), useApp((s) => s.daemon?.mode));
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
    <Section title={t.settings.noProject}>
      <Row label={t.settings.folder} hint={t.settings.folderHint}>
        <form onSubmit={submit} className="flex items-center gap-2">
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
            className={cx(fieldClass, "w-56 font-mono text-xs phone:w-40", error && "border-ember")}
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
    </Section>
  );
}

function Shortcuts() {
  const t = useT();
  return (
    <Section title={t.shortcuts.title} id="shortcuts" className="phone:hidden">
      {isTauri() && <AppShotSetting />}
      {groupedShortcuts().flatMap(({ items }) =>
        items.map((sc) => (
          <div key={sc.id} className="flex min-h-10 items-center gap-4 py-1.5">
            <span className="min-w-0 flex-1 text-sm text-ink">{t.shortcuts.items[sc.id]}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              {sc.keys.map((k) => (
                <kbd key={k} className="rounded-icon bg-cloud-line px-1.5 py-0.5 font-sans text-xs font-medium text-ink-soft">
                  {kbd(k)}
                </kbd>
              ))}
            </span>
          </div>
        )),
      )}
    </Section>
  );
}

function Connection() {
  const t = useT();
  const connection = useApp((s) => s.connection);
  const daemon = connection.state === "open" ? connection.daemon : null;
  return (
    <Section title={t.settings.connection}>
      <Row
        label={daemon ? (daemon.mode === "remote" ? `${t.common.remote}, ${daemon.hostname}` : isServedApp() ? daemon.hostname : t.settings.thisComputer) : t.sidebar.offline}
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
    </Section>
  );
}

/** On the computer: give a phone access. In the served app: give it up. */
function Phone() {
  const t = useT();
  const served = isServedApp();
  const web = useApp((s) => s.daemon?.web);
  const [open, setOpen] = useState(false);
  if (!served && !web) return null;
  return (
    <Section title={t.phone.title}>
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
    </Section>
  );
}

function Beta() {
  const t = useT();
  const { error, save } = useSave();
  // Undefined on a service older than the Bakus.
  const bakus = useApp((s) => s.settings?.bakus);
  return (
    <Section title={t.settings.beta} id="beta">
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
  const status =
    update.kind === "unsupported"
      ? t.settings.desktopOnly
      : update.kind === "checking"
        ? t.settings.checking
        : update.kind === "current"
          ? t.settings.upToDate
          : update.kind === "available" || update.kind === "installing" || update.kind === "failed"
            ? t.settings.available(update.version)
            : update.kind === "error"
              ? t.settings.checkFailedWith(update.error)
              : null;
  // The full error stays readable on hover, the row shows one line.
  const failure = update.kind === "error" || update.kind === "failed" ? update.error : undefined;

  return (
    <Section title={t.settings.about}>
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
    </Section>
  );
}
