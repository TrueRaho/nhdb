import { describe, expect, it } from "vitest";
import { DEFAULT_WAIT_MS, MAX_WAIT_MS, retryAfterMs } from "./retry-after";

describe("retryAfterMs", () => {
  it("reads whole seconds, as /api/scrape sends them", () => {
    expect(retryAfterMs("300")).toBe(300_000);
    expect(retryAfterMs(" 42 ")).toBe(42_000);
  });

  it("reads an HTTP date relative to now", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(retryAfterMs("Thu, 10 Dec 2026 12:05:00 GMT", now)).toBe(300_000);
  });

  it("waits a default minute when the header is missing or unreadable", () => {
    for (const header of [null, undefined, "", "soon", "-5", "1.5"]) {
      expect(retryAfterMs(header)).toBe(DEFAULT_WAIT_MS);
    }
  });

  it("never spins and never sleeps past the hourly window", () => {
    expect(retryAfterMs("0")).toBe(1000);
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(retryAfterMs("Thu, 10 Dec 2026 11:00:00 GMT", now)).toBe(1000);
    expect(retryAfterMs("86400")).toBe(MAX_WAIT_MS);
  });
});
