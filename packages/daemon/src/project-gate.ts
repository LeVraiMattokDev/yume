import { RpcError } from "./errors.ts";

/**
 * Keeps a project's removal apart from the work running on it.
 * While a project is being removed, new work on it is refused, and the removal waits for the work already in flight.
 */
export class ProjectGate {
  private readonly removing = new Set<string>();
  private readonly inFlight = new Map<string, number>();
  private readonly drained = new Map<string, Array<() => void>>();

  /** Refuses work on a project being removed. */
  assertOpen(...projectIds: string[]) {
    if (projectIds.some((id) => this.removing.has(id))) throw new RpcError("conflict", "This project is being removed");
  }

  /**
   * Runs async work on one or more projects (a sub-agent and its parent can live in two):
   * refused if any of them is being removed, and a removal of any of them waits for it to end.
   * All are taken at once, in a fixed order, and `run` itself never waits: nothing is ever half held,
   * so a removal only ever waits for work that is already running.
   */
  async run<T>(projectIds: string | string[], work: () => Promise<T>): Promise<T> {
    const ids = [...new Set(typeof projectIds === "string" ? [projectIds] : projectIds)].sort();
    this.assertOpen(...ids);
    for (const id of ids) this.inFlight.set(id, (this.inFlight.get(id) ?? 0) + 1);
    try {
      return await work();
    } finally {
      for (const id of ids) this.leave(id);
    }
  }

  private leave(projectId: string) {
    const left = (this.inFlight.get(projectId) ?? 1) - 1;
    if (left > 0) return void this.inFlight.set(projectId, left);
    this.inFlight.delete(projectId);
    const waiting = this.drained.get(projectId) ?? [];
    this.drained.delete(projectId);
    for (const wake of waiting) wake();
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
