import { describe, expect, it } from "vitest";
import { commitBatches, MAX_COMMIT_BATCH } from "./commit-batch";

describe("commitBatches", () => {
  it("keeps order and cuts by count", () => {
    const items = Array.from({ length: MAX_COMMIT_BATCH * 2 + 3 }, (_, i) => i);
    const batches = commitBatches(items, () => 1);
    expect(batches.map((b) => b.length)).toEqual([MAX_COMMIT_BATCH, MAX_COMMIT_BATCH, 3]);
    expect(batches.flat()).toEqual(items);
  });

  it("cuts by bytes before the count is reached", () => {
    expect(commitBatches([1, 2, 3, 4, 5], () => 40, 10, 100)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("never leaves an oversized item without a batch", () => {
    expect(commitBatches(["big", "small"], (s) => (s === "big" ? 500 : 1), 10, 100)).toEqual([["big"], ["small"]]);
  });

  it("returns nothing for nothing", () => {
    expect(commitBatches([], () => 1)).toEqual([]);
  });
});
