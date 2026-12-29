import { describe, expect, it, vi } from "vitest";
import type { DaemonEvent } from "@yume/protocol";
import { estimateTokens, StreamRate, watchReply } from "./stream-rate.ts";

describe("stream rate", () => {
  it("waits for a timed stream and excludes the initial burst", () => {
    const rate = new StreamRate();
    expect(rate.read(0)).toBeNull();
    rate.add("a".repeat(500), 0);
    rate.add("abcd", 50);
    expect(rate.read(500)).toBeNull();
    rate.add("abcd", 500);
    expect(rate.read(500)).toBeCloseTo(3.2);
  });

  it("smooths uneven chunks and expires old bursts", () => {
    const rate = new StreamRate();
    rate.add("start", 0);
    rate.add("x".repeat(40), 500);
    rate.add("abcd", 1000);
    expect(rate.read(1000)).toBeCloseTo(8.8);
    rate.add("abcd", 2000);
    expect(rate.read(2000)).toBeCloseTo(4.8);
    rate.add("abcd", 3000);
    expect(rate.read(3000)).toBeCloseTo(10.4 / 3);
    rate.add("abcd", 4000);
    expect(rate.read(4000)).toBeCloseTo(0.8);
  });

  it("counts content consistently across batched deltas and excludes the first batch", () => {
    const rate = new StreamRate();
    rate.add("first", 0);
    rate.add("batch", 0);
    rate.add("return item", 250);
    rate.add("Id + 12", 750);
    rate.add("3;", 1000);
    expect(rate.read(1000)).toBeCloseTo(estimateTokens("return itemId + 123;"));
    expect(estimateTokens("a=1;")).toBeGreaterThan(estimateTokens("abcd"));
  });

  // Reference counts from tiktoken o200k_base. These are regression samples, not a universal bound.
  it.each([
    ["The reply is ready. Check the data before continuing.", 11],
    ["La réponse est prête. Vérifiez les données avant de continuer.", 13],
    ["const total = items.reduce((sum, item) => sum + item.price, 0);", 19],
  ] as const)("approximates BPE for %s", (text, expected) => {
    expect(Math.abs(estimateTokens(text) / expected - 1)).toBeLessThan(0.2);
  });

  it("hides stale samples and starts fresh after a pause or tool", () => {
    const rate = new StreamRate();
    rate.add("first", 0);
    rate.add("next", 500);
    expect(rate.read(2500)).toBeNull();
    rate.add("restart", 3000);
    expect(rate.read(3000)).toBeNull();
    rate.add("more", 3500);
    rate.reset();
    expect(rate.read(3500)).toBeNull();
  });
});

it("counts only the current reply and stops updating after unmount", () => {
  vi.useFakeTimers();
  let emit!: (event: DaemonEvent) => void;
  const update = vi.fn();
  const unsubscribe = vi.fn();
  const stop = watchReply("current", (listener) => {
    emit = listener;
    return unsubscribe;
  }, update);
  const delta = (messageId: string) => emit({ type: "message.delta", threadId: "thread", messageId, partIndex: 0, kind: "text", text: "abcd" });
  try {
    delta("current");
    vi.advanceTimersByTime(500);
    delta("other");
    delta("current");
    vi.advanceTimersByTime(250);
    expect(update).toHaveBeenLastCalledWith(1.6);
    emit({
      type: "message.part", threadId: "thread", messageId: "current", partIndex: 1,
      part: { kind: "tool", toolId: "tool", name: "Read", title: "Read file", category: "read", status: "running" },
    });
    expect(update).toHaveBeenLastCalledWith(null);
    delta("current");
    vi.advanceTimersByTime(250);
    expect(update).toHaveBeenLastCalledWith(null);
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
    update.mockClear();
    vi.advanceTimersByTime(500);
    expect(update).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("starts a new sampling window when approval is requested or resolved", () => {
  vi.useFakeTimers();
  let emit!: (event: DaemonEvent) => void;
  const update = vi.fn();
  const stop = watchReply("m", (listener) => {
    emit = listener;
    return () => {};
  }, update);
  const base = { threadId: "t", messageId: "m", partIndex: 0 };
  const delta = () => emit({ ...base, type: "message.delta", kind: "text", text: "abcd" });
  try {
    for (const status of ["pending", "allowed"] as const) {
      delta();
      vi.advanceTimersByTime(500);
      delta();
      vi.advanceTimersByTime(250);
      expect(update).toHaveBeenLastCalledWith(1.6);
      emit({ ...base, type: "message.part", part: { kind: "approval", requestId: "r", title: "Edit", toolName: "Edit", status } });
      expect(update).toHaveBeenLastCalledWith(null);
      vi.advanceTimersByTime(250);
      expect(update).toHaveBeenLastCalledWith(null);
    }
  } finally {
    stop();
    vi.useRealTimers();
  }
});
