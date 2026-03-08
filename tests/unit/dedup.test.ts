import { describe, it, expect, vi, beforeEach } from "vitest";
import { isMessageProcessed, markMessageProcessed } from "../../src/dedup";

describe("message deduplication", () => {
  beforeEach(() => {
    // Reset internal state by processing enough messages
    vi.useFakeTimers();
    vi.setSystemTime(Date.now());
  });

  it("should not report unprocessed message as processed", () => {
    expect(isMessageProcessed("unique-key-1")).toBe(false);
  });

  it("should report processed message as duplicate", () => {
    markMessageProcessed("key-2");
    expect(isMessageProcessed("key-2")).toBe(true);
  });

  it("should expire messages after TTL", () => {
    markMessageProcessed("key-3");
    expect(isMessageProcessed("key-3")).toBe(true);

    // Advance time past TTL (60s)
    vi.advanceTimersByTime(61000);
    expect(isMessageProcessed("key-3")).toBe(false);
  });

  it("should handle different keys independently", () => {
    markMessageProcessed("key-a");
    expect(isMessageProcessed("key-a")).toBe(true);
    expect(isMessageProcessed("key-b")).toBe(false);
  });
});
