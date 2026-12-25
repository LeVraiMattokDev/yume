import type { AcpAgent, Json } from "./acp-agent.ts";

/** An open agent holds some 300 MB: only the last threads used keep theirs, for as long as a reply takes to read. */
const MAX_KEPT = 2;
const KEPT_MS = 5 * 60_000;

/** Updates that say the agent is at work. */
const WORK = ["agent_message_chunk", "agent_thought_chunk", "tool_call"];

interface Kept {
  agent: AcpAgent;
  fits: string;
  timer: NodeJS.Timeout;
  closing?: Promise<void>;
}

/** Agents that stay open between two turns of a thread, for those that take seconds to start. */
export class KeptAgents {
  private readonly agents = new Map<string, Kept>();

  /** The thread's agent, when it can play the turn as it stands. Another one is closed first: it still holds the session. */
  async take(threadId: string, fits: string): Promise<AcpAgent | null> {
    const kept = this.agents.get(threadId);
    if (!kept || kept.closing || kept.fits !== fits) {
      await this.release(threadId);
      return null;
    }
    clearTimeout(kept.timer);
    this.agents.delete(threadId);
    return kept.agent;
  }

  /** `fits`: what the turn that takes it back must ask for. */
  keep(threadId: string, fits: string, agent: AcpAgent) {
    const letGo = () => void this.release(threadId);
    const kept: Kept = { agent, fits, timer: setTimeout(letGo, KEPT_MS).unref() };
    this.agents.set(threadId, kept);
    agent.onStderr = () => {};
    // Nobody is there to watch it work or to answer it.
    agent.conn.onNotification = (_method, { update }) => {
      if (WORK.includes(String((update as Json | undefined)?.sessionUpdate))) letGo();
    };
    agent.conn.onRequest = async () => {
      letGo();
      throw new Error("No turn is running");
    };
    void agent.exited.then(() => {
      if (this.agents.get(threadId) === kept) letGo();
    });
    const [oldest] = this.agents.keys();
    if (this.agents.size > MAX_KEPT) void this.release(oldest!);
  }

  /** Closes the thread's agent; its folder is free once this resolves. */
  async release(threadId: string): Promise<void> {
    const kept = this.agents.get(threadId);
    if (!kept) return;
    clearTimeout(kept.timer);
    kept.closing ??= kept.agent.close().finally(() => this.agents.delete(threadId));
    await kept.closing;
  }

  async releaseAll(): Promise<void> {
    await Promise.all([...this.agents.keys()].map((threadId) => this.release(threadId)));
  }
}
