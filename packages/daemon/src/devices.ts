import { createHmac, randomBytes } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { DEVICE_NAME_MAX, DEVICE_PLATFORMS, type Device, type DevicePlatform, type PairedDevice, type RpcParams } from "@yume/protocol";
import type { Db } from "./db/index.ts";
import { devices } from "./db/schema.ts";
import { newId } from "./store.ts";
import type { EventBus } from "./turns.ts";

export interface NewDevice {
  name: string;
  platform: DevicePlatform;
}

export type PushTarget = Pick<typeof devices.$inferSelect, "id" | "pushLocale" | "pushApprovals" | "pushFinished"> & { pushToken: string };

/** What a phone says of itself when it pairs; null when it makes no sense. */
export function readDevice(value: unknown): NewDevice | null {
  if (typeof value !== "object" || value === null) return null;
  const { name, platform } = value as Record<string, unknown>;
  // eslint-disable-next-line no-control-regex
  const clean = typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, DEVICE_NAME_MAX) : "";
  const known = DEVICE_PLATFORMS.find((p) => p === platform);
  return clean && known ? { name: clean, platform: known } : null;
}

/** Paired phones and their keys. `online` counts their open connections, in memory. */
export class DeviceService {
  private online = new Map<string, number>();
  /** Who waits to know whether a connected phone is really there. */
  private doubts = new Map<string, ((there: boolean) => void)[]>();
  /** Tells one daemon from another without saying anything of its token. */
  readonly computerId: string;

  constructor(private readonly deps: { db: Db; bus: EventBus; token: string; hostname: string }) {
    this.computerId = createHmac("sha256", deps.token).update("computer").digest("hex").slice(0, 32);
  }

  list(): Device[] {
    return this.deps.db
      .select()
      .from(devices)
      .orderBy(asc(devices.createdAt))
      .all()
      .map(({ id, name, platform, createdAt, seenAt, pushToken }) => ({ id, name, platform, createdAt, seenAt, online: this.isOnline(id), push: pushToken !== null }));
  }

  isOnline(id: string): boolean {
    return this.online.has(id);
  }

  /** Key of a paired phone; undefined once it is removed. */
  key(id: string): string | undefined {
    return this.deps.db.select({ key: devices.key }).from(devices).where(eq(devices.id, id)).get()?.key;
  }

  async pair({ name, platform }: NewDevice): Promise<PairedDevice> {
    const now = Date.now();
    const id = newId("dev");
    const key = randomBytes(32).toString("base64url");
    this.deps.db.insert(devices).values({ id, name, platform, key, createdAt: now, seenAt: now }).run();
    this.changed();
    return { deviceId: id, token: key, computerId: this.computerId, computerName: this.deps.hostname };
  }

  remove(id: string): boolean {
    const gone = this.deps.db.delete(devices).where(eq(devices.id, id)).run().changes > 0;
    if (gone) this.changed();
    return gone;
  }

  came(id: string) {
    this.online.set(id, (this.online.get(id) ?? 0) + 1);
    this.seen(id);
  }

  /** `answered`: false when it went away without a word. */
  left(id: string, answered: boolean) {
    const open = (this.online.get(id) ?? 1) - 1;
    if (open > 0) this.online.set(id, open);
    else this.online.delete(id);
    if (answered || open <= 0) this.heard(id, answered);
    this.seen(id);
  }

  /** Whether a phone that counts as connected really is: true once it answers, false when it is let go of before. */
  isThere(id: string): Promise<boolean> {
    return new Promise((tell) => this.doubts.set(id, [...(this.doubts.get(id) ?? []), tell]));
  }

  heard(id: string, there = true) {
    for (const tell of this.doubts.get(id) ?? []) tell(there);
    this.doubts.delete(id);
  }

  setPush(id: string, { token, locale, approvals, finished }: RpcParams<"devices.push">) {
    this.deps.db.transaction((tx) => {
      // A phone that paired again keeps its push token: the pairing before must not notify it too.
      if (token) tx.update(devices).set({ pushToken: null }).where(eq(devices.pushToken, token)).run();
      tx.update(devices).set({ pushToken: token, pushLocale: locale, pushApprovals: approvals, pushFinished: finished }).where(eq(devices.id, id)).run();
    });
    this.changed();
  }

  /** The push service says the app is gone from that phone. */
  dropPushToken(token: string) {
    if (this.deps.db.update(devices).set({ pushToken: null }).where(eq(devices.pushToken, token)).run().changes) this.changed();
  }

  /** Phones that take notifications. */
  pushTargets(): PushTarget[] {
    return this.deps.db
      .select()
      .from(devices)
      .all()
      .filter((d): d is typeof d & { pushToken: string } => d.pushToken !== null);
  }

  private seen(id: string) {
    try {
      this.deps.db.update(devices).set({ seenAt: Date.now() }).where(eq(devices.id, id)).run();
    } catch (err) {
      // Only a date. A full disk must not keep a phone out, and an error when it leaves would stop the daemon.
      console.error("[devices]", err);
    }
    this.changed();
  }

  private changed() {
    this.deps.bus.publish({ type: "devices.updated", devices: this.list() });
  }
}
