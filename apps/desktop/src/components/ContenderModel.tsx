import { AgentMark } from "./AgentMark.tsx";
import { useT } from "../i18n/index.ts";
import { useApp } from "../state/store.ts";
import { contenderName } from "./ModelPicker.tsx";

/** Beside the title of a thread: its model when it is one of several contenders, as they all carry the title of their task. */
export function ContenderModel({ threadId }: { threadId: string }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const thread = useApp((s) => (s.comparisons.some((c) => c.threadIds.includes(threadId)) ? s.threads.find((x) => x.id === threadId) : undefined));
  if (!thread) return null;
  return <span className="max-w-[40%] shrink-0 truncate text-xs text-ink-mute"><AgentMark id={thread.providerId} size={14} /> {contenderName(providers, thread, t)}</span>;
}
