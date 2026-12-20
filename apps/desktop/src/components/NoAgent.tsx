import { useState } from "react";
import { cx } from "@yume/ui";
import type { ProviderInfo } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { refreshProviders } from "../state/store.ts";
import { IconCheck, IconCopy, IconRefresh } from "./icons.tsx";

/** Whether no agent can run a turn yet (the list is loaded and none is installed). */
export const noAgentReady = (providers: ProviderInfo[]) => providers.length > 0 && !providers.some((p) => p.availability.state === "ready");

/** One install command on a dark strip, with a copy button (also usable in Settings). */
export function InstallCommand({ command, className }: { command: string; className?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className={cx("flex items-center gap-2 rounded-chip bg-night py-1 pr-1 pl-3 font-mono text-xs leading-relaxed text-night-ink", className)}>
      <code className="min-w-0 flex-1 py-1 break-words">{command}</code>
      <button
        type="button"
        onClick={() =>
          void copyText(command).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
        className="grid size-7 shrink-0 place-items-center rounded-icon text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        aria-label={t.models.copyCommand}
        title={copied ? t.common.copied : t.common.copy}
      >
        {copied ? <IconCheck width={15} height={15} /> : <IconCopy width={15} height={15} />}
      </button>
    </div>
  );
}

/** First run without any coding agent: what to install, in place of the composer. */
export function NoAgent({ providers }: { providers: ProviderInfo[] }) {
  const t = useT();
  const [checking, setChecking] = useState(false);
  const installable = providers.filter((p) => p.availability.state === "missing" && p.availability.installHint);

  async function check() {
    setChecking(true);
    try {
      await refreshProviders();
    } catch {
      // still disconnected: the list stays as it was
    } finally {
      setChecking(false);
    }
  }

  return (
    <section aria-labelledby="no-agent-title" className="rounded-bubble bg-cloud-warm p-5 text-ink shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade/70">
      <h2 id="no-agent-title" className="text-base font-semibold">
        {t.noAgent.title}
      </h2>
      <p className="mt-0.5 text-sm text-ink-soft">{t.noAgent.install}</p>
      <ul className="mt-3 space-y-2">
        {installable.map((p) => (
          <li key={p.id}>
            <p className="mb-1 text-xs font-medium text-ink-soft">{p.label}</p>
            <InstallCommand command={p.availability.state === "missing" ? (p.availability.installHint ?? "") : ""} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => void check()}
        disabled={checking}
        className="yume-press mt-4 flex h-9 items-center gap-2 rounded-chip bg-sky px-3.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-70"
      >
        <IconRefresh width={16} height={16} className={cx(checking && "animate-spin")} />
        {checking ? t.noAgent.checking : t.noAgent.checkAgain}
      </button>
    </section>
  );
}
