import { describe, expect, it } from "vitest";
import { foldSeries } from "./series-fold";

// Series 0 reads 3, 1, 2; series 1 reads 7, 8.
const INDEX = { series: [[3, 1, 2], [7, 8]], of: { 3: 0, 1: 0, 2: 0, 7: 1, 8: 1 } };

describe("foldSeries", () => {
  it("puts each series where its best-placed part is, and keeps other titles as they are", () => {
    expect(foldSeries([9, 2, 8, 1, 7, 3], INDEX, new Set([9, 1, 2, 3, 7, 8]))).toEqual([
      { hashtag: 9 },
      { hashtag: 3, series: 0, matching: 3 },
      { hashtag: 7, series: 1, matching: 2 },
    ]);
  });

  it("shows the first unread part in reading order, or the first part once all are read", () => {
    expect(foldSeries([1, 2, 3], INDEX, new Set([2]))[0].hashtag).toBe(2);
    expect(foldSeries([1, 2, 3], INDEX, new Set())[0].hashtag).toBe(3);
  });

  it("counts only the parts the query matched, and shows one of them", () => {
    expect(foldSeries([2, 1], INDEX, new Set())).toEqual([{ hashtag: 1, series: 0, matching: 2 }]);
  });

  it("changes nothing without series", () => {
    expect(foldSeries([4, 5], { series: [], of: {} }, new Set())).toEqual([{ hashtag: 4 }, { hashtag: 5 }]);
  });
});
