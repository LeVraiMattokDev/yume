import { useEffect, useState, type FormEvent } from "react";
import { cx } from "@yume/ui";
import type { BotState } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { openExternal } from "../lib/open-external.ts";
import { loadBot, pairBot, unpairBot, updateBot, useApp } from "../state/store.ts";
import { Choice } from "./Choice.tsx";
import { Row, Section, SoftButton, Toggle } from "./Modal.tsx";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const fieldClass =
  "w-56 rounded-chip border border-cloud-line bg-cloud px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus-visible:border-sky focus-visible:ring-2 focus-visible:ring-glow";

/**
 * Yume's own Telegram bot: run by the Yume service, so it needs no public address. Paired chats
 * talk to an agent, answer approvals and hear when threads finish. Hidden with an older service.
 */
export function BotSection() {
  const t = useT();
  const bot = useApp((s) => s.bot);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void loadBot(), []);
  if (!bot) return null;

  const run = (action: () => Promise<unknown>) => {
    setError(null);
    action().catch((e: unknown) => setError(errorText(e)));
  };

  return (
    <Section title={t.bot.title} id="bot">
      {bot.configured ? <Connected bot={bot} run={run} /> : <TokenRow run={run} />}
      {error && (
        <p role="alert" className="py-2 text-xs text-ember [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
    </Section>
  );
}

type Run = (action: () => Promise<unknown>) => void;

function TokenRow({ run }: { run: Run }) {
  const t = useT();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim() || busy) return;
    setBusy(true);
    run(() => updateBot({ token: token.trim() }).finally(() => setBusy(false)));
  };
  return (
    <Row label={t.bot.token} hint={t.bot.tokenHint}>
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="123456:ABC…"
          aria-label={t.bot.token}
          autoComplete="off"
          spellCheck={false}
          className={fieldClass}
        />
        <button
          type="submit"
          disabled={!token.trim() || busy}
          className="yume-press rounded-chip bg-sky px-2.5 py-1.5 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? t.bot.connecting : t.bot.connect}
        </button>
      </form>
    </Row>
  );
}

function Connected({ bot, run }: { bot: BotState; run: Run }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const projects = useApp((s) => s.projects);
  const threads = useApp((s) => s.threads);
  const [confirm, setConfirm] = useState(false);
  const agents = providers.filter((p) => p.enabled !== false && p.availability.state === "ready");
  const status = bot.status === "online" ? t.bot.online : bot.status === "error" ? bot.error ?? t.bot.offline : bot.status === "connecting" ? t.bot.connecting : t.bot.offline;

  return (
    <>
      <Row label={bot.username ? `@${bot.username}` : t.bot.title} hint={<span className={cx(bot.status === "error" && "text-ember")}>{status}</span>}>
        <span className={cx("size-2 rounded-full", bot.status === "online" ? "bg-leaf" : bot.status === "error" ? "bg-ember" : "bg-cloud-shade")} aria-hidden />
        {confirm ? (
          <>
            <SoftButton onClick={() => setConfirm(false)}>{t.common.cancel}</SoftButton>
            <SoftButton onClick={() => run(() => updateBot({ token: null }))}>{t.bot.removeConfirm}</SoftButton>
          </>
        ) : (
          <SoftButton onClick={() => setConfirm(true)}>{t.bot.remove}</SoftButton>
        )}
      </Row>
      <Row label={t.bot.agent} hint={t.bot.agentHint}>
        <Choice
          label={t.bot.agent}
          value={bot.providerId ?? ""}
          options={[{ id: "", label: t.bot.defaultAgent }, ...agents.map((p) => ({ id: p.id, label: p.label }))]}
          onChange={(id) => run(() => updateBot({ providerId: id || null }))}
        />
      </Row>
      <Row label={t.bot.project}>
        <Choice
          label={t.bot.project}
          value={bot.projectId ?? ""}
          options={[{ id: "", label: t.bot.noProject }, ...projects.filter((p) => !p.scratch).map((p) => ({ id: p.id, label: p.name }))]}
          onChange={(id) => run(() => updateBot({ projectId: id || null }))}
        />
      </Row>
      <Row label={t.bot.notify} hint={t.bot.notifyHint}>
        <Toggle checked={bot.notify} onChange={(on) => run(() => updateBot({ notify: on }))} label={t.bot.notify} />
      </Row>
      {bot.chats.map((chat) => {
        const thread = chat.threadId ? threads.find((x) => x.id === chat.threadId) : undefined;
        return (
          <Row key={chat.id} label={chat.name} hint={thread ? t.bot.writingTo(thread.title) : t.bot.paired}>
            <SoftButton onClick={() => run(() => unpairBot(chat.id))}>{t.bot.unpair}</SoftButton>
          </Row>
        );
      })}
      <PairRow bot={bot} run={run} />
    </>
  );
}

function PairRow({ bot, run }: { bot: BotState; run: Run }) {
  const t = useT();
  const pairing = bot.pairing;
  if (!pairing) {
    return (
      <Row label={t.bot.pair} hint={t.bot.pairHint}>
        <SoftButton onClick={() => run(pairBot)} disabled={bot.status === "error" && !bot.username}>
          {t.bot.pairAction}
        </SoftButton>
      </Row>
    );
  }
  return (
    <Row label={t.bot.pair} hint={<span className="font-mono">{t.bot.orSend(pairing.code, bot.username ?? "")}</span>}>
      <button
        type="button"
        onClick={() => void openExternal(pairing.link).catch(() => {})}
        className="yume-press rounded-chip bg-sky px-2.5 py-1.5 text-sm font-medium text-white"
      >
        {t.bot.openTelegram}
      </button>
    </Row>
  );
}
