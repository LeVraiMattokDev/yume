import { useEffect, useState, type FormEvent } from "react";
import { cx } from "@yume/ui";
import { EXECUTION_MODES, type ProviderInfo } from "@yume/protocol";
import { LOCALES, setLocale, useLocale, useT } from "../i18n/index.ts";
import { displayPath } from "../lib/paths.ts";
import { prefersReducedMotion } from "../lib/presence.ts";
import { checkForUpdates, installUpdate, useAppUpdate } from "../lib/updater.ts";
import { APP_VERSION, RELEASES } from "../lib/whats-new.ts";
import { forgetConnection, openMcp, openScreen, showWhatsNew, updateSettings, useApp } from "../state/store.ts";
import { effortLabel } from "./EffortPicker.tsx";
import { IconHome, IconPlug, IconSparkle } from "./icons.tsx";
import { Modal, Row, Section, SoftButton, Toggle } from "./Modal.tsx";
import { Segmented } from "./Segmented.tsx";
import { SkyChoices } from "./SkyChoices.tsx";

const close = () => openScreen(null);

/** Levels offered as a default: each model then uses the closest one it accepts. */
const DEFAULT_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** Settings: short rows, one control each. Daemon settings apply to every device using this daemon. */
export function SettingsScreen() {
  const t = useT();
  const section = useApp((s) => s.screenSection);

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
    <Modal title={t.settings.title} onClose={close}>
      <div className="space-y-6">
        <General />
        <Agents />
        <NoProject />
        <Connection />
        <About />
      </div>
    </Modal>
  );
}

const selectClass =
  "rounded-chip border border-cloud-line bg-cloud px-2.5 py-1.5 text-sm text-ink outline-none focus-visible:border-sky";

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
  const enabledIds = providers.filter((p) => p.enabled !== false).map((p) => p.id);
  const choices = providers.filter((p) => p.enabled !== false && p.availability.state === "ready");

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...enabledIds, id] : enabledIds.filter((x) => x !== id);
    // Every provider enabled: store "all" so agents added later show up too.
    void updateSettings({ enabledProviders: next.length === providers.length ? null : next });
  };

  return (
    <Section title={t.settings.agents} id="agents">
      {providers.map((p) => {
        const ready = p.availability.state === "ready";
        const isLast = p.enabled !== false && enabledIds.length === 1;
        return (
          <Row key={p.id} label={p.label} hint={ready ? versionOf(p) ?? t.models.ready : t.models.notInstalled}>
            <span className={cx("size-2 rounded-full", ready ? "bg-leaf" : "bg-cloud-shade")} aria-hidden />
            <Toggle checked={p.enabled !== false} disabled={isLast || !settings} onChange={(on) => toggle(p.id, on)} label={t.settings.showAgent(p.label)} />
          </Row>
        );
      })}
      {settings && (
        <>
      <Row label={t.settings.defaultAgent}>
        <select
          value={settings.defaultProviderId ?? ""}
          onChange={(e) => void updateSettings({ defaultProviderId: e.target.value || null })}
          aria-label={t.settings.defaultAgent}
          className={selectClass}
        >
          <option value="">{t.settings.auto}</option>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </Row>
      <Row label={t.settings.defaultMode}>
        <Segmented
          label={t.settings.defaultMode}
          value={settings.defaultMode}
          options={EXECUTION_MODES.map((mode) => ({ id: mode, label: t.modes[mode].label, title: t.modes[mode].hint }))}
          onChange={(mode) => void updateSettings({ defaultMode: mode })}
        />
      </Row>
      <Row label={t.settings.defaultEffort} hint={t.settings.defaultEffortHint}>
        <select
          value={settings.defaultEffort ?? ""}
          onChange={(e) => void updateSettings({ defaultEffort: e.target.value || null })}
          aria-label={t.settings.defaultEffort}
          className={selectClass}
        >
          <option value="">{t.effort.auto}</option>
          {DEFAULT_EFFORTS.map((level) => (
            <option key={level} value={level}>
              {effortLabel(level, t)}
            </option>
          ))}
        </select>
      </Row>
        </>
      )}
    </Section>
  );
}

function NoProject() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const homeDir = useApp((s) => s.daemon?.homeDir);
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
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(value.trim() ? value.trim() : null);
  };
  const dirty = value.trim() !== (current ? displayPath(current, homeDir) : "");

  return (
    <Section title={t.settings.noProject}>
      <Row label={t.settings.folder} hint={error ?? undefined}>
        <form onSubmit={submit} className="flex items-center gap-2">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t.settings.home}
            aria-label={t.settings.folder}
            spellCheck={false}
            className={cx(selectClass, "w-56 font-mono text-xs", error && "border-ember")}
          />
          {dirty && (
            <button type="submit" className="rounded-chip bg-sky px-2.5 py-1.5 text-sm font-medium text-white">
              {t.common.save}
            </button>
          )}
          {current && !dirty && (
            <SoftButton onClick={() => void save(null)} title={t.settings.home}>
              <IconHome width={16} height={16} />
            </SoftButton>
          )}
        </form>
      </Row>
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
        label={daemon ? `${daemon.mode === "remote" ? t.common.remote : t.common.local}, ${daemon.hostname}` : t.sidebar.offline}
        hint={daemon ? `Daemon ${daemon.version}` : undefined}
      >
        <SoftButton onClick={() => forgetConnection()}>
          {t.settings.switch}
        </SoftButton>
      </Row>
      <Row label="MCP">
        <SoftButton onClick={() => openMcp()}>
          <IconPlug width={16} height={16} />
          {t.settings.open}
        </SoftButton>
      </Row>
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
