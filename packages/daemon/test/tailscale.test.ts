import { expect, it, vi } from "vitest";
import { readServeStatus, readTailnetHost } from "../src/tailscale.ts";

const output = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({
  execFile(_command: string, args: string[], _options: unknown, done: (error: Error | null, stdout: string) => void) {
    const status = output(args);
    done(status ? null : new Error("missing CLI"), JSON.stringify(status));
  },
}));

it("still reads the Serve configuration for phone pairing", async () => {
  output.mockReturnValue({ Web: {} });
  expect(await readServeStatus()).toEqual({ Web: {} });
  expect(output).toHaveBeenLastCalledWith(["serve", "status", "--json"]);
});

it.each(["renamed.tail123.ts.net.", "renamed.tail123.ts.net"])("uses the connected node DNS name %s before Serve is configured", async (DNSName) => {
  output.mockReturnValue({ BackendState: "Running", Self: { DNSName, Online: true } });
  expect(await readTailnetHost()).toBe("renamed.tail123.ts.net");
  expect(output).toHaveBeenLastCalledWith(["status", "--json", "--peers=false"]);
});

it.each([
  null,
  { BackendState: "Stopped", Self: { DNSName: "old.tail123.ts.net." } },
  { BackendState: "Running", Self: { Online: false, DNSName: "old.tail123.ts.net." } },
  { BackendState: "Running", Self: {} },
])("returns no host without an active DNS name (%j)", async (status) => {
  output.mockReturnValue(status);
  expect(await readTailnetHost()).toBeNull();
});
