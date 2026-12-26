import { AgentMark } from "./AgentMark.tsx";
import { useEffect, useState } from "react";
import { cx } from "@yume/ui";
import type { ProviderAvailability, ProviderInfo } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { refreshProviders } from "../state/store.ts";
import { IconCheck, IconCopy, IconRefresh } from "./icons.tsx";

/** Whether no agent can run a turn yet: the list is loaded and none is installed, or may turn out to be. */
export const noAgentReady = (providers: ProviderInfo[]) => providers.length > 0 && !providers.some((p) => ["ready", "checking"].includes(p.availability.state));

/** Whether another check may find the agent ready: the user signs in, or updates it. */
export const canBeFixed = ({ state }: ProviderAvailability) => state === "auth-required" || state === "unavailable";

export function providerSetup(availability: ProviderAvailability, t: Messages): { title: string; hint?: string; command?: string } | null {
  switch (availability.state) {
    case "auth-required":
      return { title: t.models.signInRequired, hint: t.models.subscriptionSignIn, command: availability.loginCommand };
    case "missing":
      return { title: t.models.notInstalled, command: availability.installHint };
    case "unavailable":
      return { title: t.models.unavailable, hint: availability.reason };
    case "checking":
      return { title: t.noAgent.checking };
    case "planned":
      return { title: t.models.soon };
    case "ready":
      return null;
  }
}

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

export function CheckProviders({ primary = false }: { primary?: boolean }) {
  const t = useT();
  const [checking, setChecking] = useState(false);

  async function check() {
    setChecking(true);
    try {
      await refreshProviders(true);
    } catch {
      // still disconnected: the list stays as it was
    } finally {
      setChecking(false);
    }
  }

  // Back from the terminal where the agent was installed, or signed in.
  useEffect(() => {
    if (checking) return;
    const back = () => void check();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [checking]);

  return (
    <button
      type="button"
      onClick={() => void check()}
      disabled={checking}
      className={cx(
        "yume-press flex items-center gap-2 rounded-chip text-sm font-medium disabled:opacity-70",
        primary ? "mt-4 h-9 bg-sky px-3.5 text-white shadow-[var(--shadow-ink-sm)]" : "px-2.5 py-1.5 text-sky-ink hover:bg-sky/8",
      )}
    >
      <IconRefresh width={16} height={16} className={cx(checking && "animate-spin")} />
      {checking ? t.noAgent.checking : t.noAgent.checkAgain}
    </button>
  );
}

/** First run without a ready coding agent, in place of the composer. */
export function NoAgent({ providers }: { providers: ProviderInfo[] }) {
  const t = useT();
  // The installed ones first: they are the closest to ready.
  const setup = [...providers]
    .sort((a, b) => Number(canBeFixed(b.availability)) - Number(canBeFixed(a.availability)))
    .flatMap((p) => {
      const info = providerSetup(p.availability, t);
      return info && (info.hint || info.command) ? [{ ...info, id: p.id, label: p.label }] : [];
    });
  return (
    <section aria-labelledby="no-agent-title" className="rounded-bubble bg-cloud-warm p-5 text-ink shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade/70">
      <h2 id="no-agent-title" className="text-base font-semibold">
        {t.noAgent.title}
      </h2>
      <p className="mt-0.5 text-sm text-ink-soft">{t.noAgent.install}</p>
      {/* All of them would push the button out of the window: the home screen gives the card its lower half. */}
      <ul className="yume-scroll mt-3 max-h-[calc(53vh-10rem)] space-y-2 overflow-y-auto">
        {setup.map((p) => (
          <li key={p.id}>
            <p className="mb-1 text-xs font-medium text-ink-soft"><AgentMark id={p.id} /> {p.label}</p>
            {p.hint && <p className="mb-1 text-xs text-ink-soft">{p.hint}</p>}
            {p.command && <InstallCommand command={p.command} />}
          </li>
        ))}
      </ul>
      <CheckProviders primary />
    </section>
  );
}
