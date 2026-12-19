import { RpcError } from "./errors.ts";

/**
 * Keeps a project's removal apart from the work running on it.
 * While a project is being removed, new work on it is refused, and the removal waits for the work already in flight.
 */
export class ProjectGate {
  private readonly removing = new Set<string>();
  private readonly inFlight = new Map<string, number>();
  private readonly drained = new Map<string, Array<() => void>>();

  isRemoving(projectId: string): boolean {
    return this.removing.has(projectId);
  }

  /** Refuses work on a project being removed. */
  assertOpen(projectId: string) {
    if (this.removing.has(projectId)) throw new RpcError("conflict", "This project is being removed");
  }

  /** Runs async work on a project: refused during a removal, which waits for it to end. */
  async run<T>(projectId: string, work: () => Promise<T>): Promise<T> {
    this.assertOpen(projectId);
    this.inFlight.set(projectId, (this.inFlight.get(projectId) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = (this.inFlight.get(projectId) ?? 1) - 1;
      if (left > 0) this.inFlight.set(projectId, left);
      else {
        this.inFlight.delete(projectId);
        const waiting = this.drained.get(projectId) ?? [];
        this.drained.delete(projectId);
        for (const wake of waiting) wake();
      }
    }
  }

  /** Removes a project: refuses new work on it, waits for the work in flight, then runs `removal`. */
  async remove<T>(projectId: string, removal: () => Promise<T>): Promise<T> {
    this.assertOpen(projectId);
    this.removing.add(projectId);
    try {
      if (this.inFlight.has(projectId)) {
        await new Promise<void>((resolve) => this.drained.set(projectId, [...(this.drained.get(projectId) ?? []), resolve]));
      }
      return await removal();
    } finally {
      this.removing.delete(projectId);
    }
  }
}
