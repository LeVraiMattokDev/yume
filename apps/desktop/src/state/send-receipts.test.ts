import { describe, expect, it, vi } from "vitest";
import type { DaemonInfo, SendResult } from "@yume/protocol";
import { TransportError, type ConnectionStatus } from "../lib/daemon-client.ts";
import { ActionReceipts, type SendAction } from "./send-receipts.ts";

const open = (capable = true): ConnectionStatus => ({ state: "open", daemon: { sendReceipts: capable } as DaemonInfo });
const accepted: SendResult = { status: "started", turnId: "turn", messageId: "message" };
const lost = () => Promise.reject(new TransportError("Timed out"));

function setup() {
  const receipts = new ActionReceipts();
  const deliver = vi.fn<(requestId?: string) => Promise<SendResult>>().mockResolvedValue(accepted);
  const call = vi.fn<() => Promise<SendResult | null>>().mockResolvedValue(accepted);
  let connection = open();
  const submit = (action: SendAction = { key: "retry", intent: "original" }, threadId = "thread") => {
    const here = connection;
    return receipts.send({ source: { call }, connection, connected: () => here === connection, action, threadId, deliver });
  };
  const reconnect = (capable = true) => { connection = open(capable); };
  return { call, deliver, submit, reconnect };
}

describe("Delivery outside the composer", () => {
  it("checks the original request on a timeout and uses a new ID after a confirmed submission", async () => {
    const { call, deliver, submit } = setup();
    deliver.mockImplementationOnce(lost);
    await expect(submit()).resolves.toEqual(accepted);
    const requestId = deliver.mock.calls[0]![0];
    expect(requestId).toMatch(/^[a-f0-9]{32}$/);
    expect(call).toHaveBeenCalledExactlyOnceWith("threads.receipt", { threadId: "thread", requestId }, 120_000);
    await submit();
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver.mock.calls[1]![0]).not.toBe(requestId);
  });

  it("shares a slow check for the same retry without merging another control or destination", async () => {
    const { call, deliver, submit } = setup();
    deliver.mockImplementationOnce(lost);
    let finish!: () => void;
    call.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(accepted))));
    const first = submit();
    const second = submit();
    await submit({ key: "other", intent: "original" });
    await submit(undefined, "another");
    finish();
    await Promise.all([first, second]);
    expect(call).toHaveBeenCalledOnce();
    expect(deliver).toHaveBeenCalledTimes(3);
    expect(new Set(deliver.mock.calls.map(([id]) => id)).size).toBe(3);
  });

  it("waits for explicit absence and another click before retrying the same request", async () => {
    const { call, deliver, submit, reconnect } = setup();
    deliver.mockImplementationOnce(lost);
    call.mockResolvedValue(null);
    await expect(submit()).rejects.toThrow(/did not receive/);
    expect(deliver).toHaveBeenCalledOnce();
    reconnect();
    await submit();
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver.mock.calls[0]).toEqual(deliver.mock.calls[1]);
  });

  it("does not deliver text replaced while checking a form revision", async () => {
    const { call, deliver, submit } = setup();
    let current = true;
    const action = { key: "followUp", intent: Symbol(), current: () => current };
    deliver.mockImplementationOnce(lost);
    call.mockRejectedValueOnce(new Error("Missing"));
    await expect(submit(action)).rejects.toThrow(/uncertain/);
    let finish!: () => void;
    call.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(null))));
    const retry = submit(action);
    current = false;
    finish();
    await expect(retry).rejects.toThrow(/changed/);
    expect(deliver).toHaveBeenCalledOnce();
  });

  it("rejects a stale submit callback without contacting the service", async () => {
    const { call, deliver, submit } = setup();
    await expect(submit({ key: "followUp", intent: Symbol(), current: () => false })).rejects.toThrow(/changed/);
    expect(deliver).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("keeps a second choice separate from an unfinished send on the same control", async () => {
    const { deliver, submit } = setup();
    let finish!: () => void;
    deliver.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(accepted))));
    const first = submit({ key: "answer" });
    await expect(submit({ key: "answer" })).rejects.toThrow(/previous send/);
    finish();
    await first;
    await submit({ key: "answer" });
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver.mock.calls[0]).not.toEqual(deliver.mock.calls[1]);
  });

  it.each([true, false])("distinguishes a new choice from an accepted request (identified revision: %s)", async (identified) => {
    const { call, deliver, submit } = setup();
    const action = () => ({ key: "input", intent: identified ? Symbol() : undefined });
    deliver.mockImplementationOnce(lost);
    call.mockRejectedValueOnce(new Error("Offline"));
    await expect(submit(action())).rejects.toThrow(/uncertain/);
    await expect(submit(action())).rejects.toThrow(/earlier message was delivered/);
    expect(deliver).toHaveBeenCalledOnce();
    await submit(action());
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver.mock.calls[1]![0]).not.toBe(deliver.mock.calls[0]![0]);
  });

  it("uses a new proof for a replacement revision after verified absence", async () => {
    const { call, deliver, submit } = setup();
    deliver.mockImplementationOnce(lost);
    call.mockResolvedValue(null);
    await expect(submit({ key: "input", intent: Symbol() })).rejects.toThrow();
    await submit({ key: "input", intent: Symbol() });
    expect(deliver.mock.calls[1]![0]).not.toBe(deliver.mock.calls[0]![0]);
  });

  it("ignores a stale negative receipt after the connection changed during the check", async () => {
    const { call, deliver, submit, reconnect } = setup();
    deliver.mockImplementationOnce(lost);
    call.mockRejectedValueOnce(new Error("Offline"));
    await expect(submit()).rejects.toThrow();
    let finish!: () => void;
    call.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(null))));
    const previous = submit();
    reconnect();
    await submit();
    finish();
    await expect(previous).rejects.toThrow(/uncertain/);
    expect(deliver).toHaveBeenCalledOnce();
  });

  it("keeps an unanswered action after an invalid reply or a downgrade", async () => {
    const { call, deliver, submit, reconnect } = setup();
    deliver.mockImplementationOnce(lost);
    call.mockResolvedValueOnce({ status: "missing" } as unknown as SendResult);
    await expect(submit()).rejects.toThrow(/uncertain/);
    reconnect(false);
    await expect(submit()).rejects.toThrow(/compatible/);
    reconnect();
    await expect(submit()).resolves.toEqual(accepted);
    expect(deliver).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("does not check a definite refusal or reuse its ID", async () => {
    const { call, deliver, submit } = setup();
    deliver.mockRejectedValueOnce(new Error("Busy"));
    await expect(submit()).rejects.toThrow("Busy");
    await submit();
    expect(deliver.mock.calls[1]![0]).not.toBe(deliver.mock.calls[0]![0]);
    expect(call).not.toHaveBeenCalled();
  });

  it("keeps legacy requests free of receipt parameters and reports uncertain delivery", async () => {
    const { call, deliver, submit, reconnect } = setup();
    reconnect(false);
    deliver.mockImplementationOnce(lost);
    await expect(submit()).rejects.toThrow(/uncertain/);
    expect(deliver).toHaveBeenCalledExactlyOnceWith();
    expect(call).not.toHaveBeenCalled();
  });
});
