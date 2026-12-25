import type { ProviderQuota, QuotaWindow } from "@yume/protocol";
import type { AcpConnection, AcpSession, Json } from "./acp-agent.ts";

/** What is left of the subscription. No model request: Vibe asks its account. */
export async function accountQuota(conn: AcpConnection, { sessionId }: AcpSession): Promise<ProviderQuota | null> {
  return vibeQuota(await conn.request("_account/read", { sessionId }));
}

/** The week when the plan has one, and the month. No window when the plan or the organization does not tell. */
export function vibeQuota(account: Json, now = Date.now()): ProviderQuota | null {
  const { plan, budget } = account as { plan?: { title?: unknown } | null; budget?: Json | null };
  const week = Array.isArray(budget?.windows) ? (budget.windows as Json[]).find((w) => w.name === "week") : undefined;
  const windows = [windowOf("week", week?.usagePercentage, week?.resetsAt), windowOf("month", budget?.usagePercentage, budget?.resetAt)].filter((w) => w !== null);
  const title = typeof plan?.title === "string" ? plan.title : null;
  if (!windows.length && !title) return null;
  return { groups: windows.length ? [{ name: null, windows }] : [], plan: title, checkedAt: now };
}

function windowOf(kind: QuotaWindow["kind"], percent: unknown, resetsAt: unknown): QuotaWindow | null {
  if (typeof percent !== "number") return null;
  const reset = typeof resetsAt === "string" ? Date.parse(resetsAt) : NaN;
  return { kind, usedFraction: Math.min(1, Math.max(0, percent / 100)), resetsAt: Number.isFinite(reset) ? reset : null };
}
