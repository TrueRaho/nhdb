import { describe, expect, it } from "vitest";
import { MAX_API_KEY_LENGTH, normalizeApiKey } from "./api-key";

describe("normalizeApiKey", () => {
  it("keeps a key as pasted, trimmed", () => {
    expect(normalizeApiKey("  nh_9f3a-KEY.0001\n")).toBe("nh_9f3a-KEY.0001");
  });

  it("refuses what could not travel in an Authorization header", () => {
    for (const bad of ["", "   ", "short", "two words key", "line\r\nX-Evil: 1", "kéy-with-accent", "tab\tinside1"]) {
      expect(normalizeApiKey(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("bounds the length", () => {
    expect(normalizeApiKey("k".repeat(MAX_API_KEY_LENGTH))).not.toBeNull();
    expect(normalizeApiKey("k".repeat(MAX_API_KEY_LENGTH + 1))).toBeNull();
  });
});
