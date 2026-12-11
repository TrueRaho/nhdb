import { describe, expect, it } from "vitest";
import { allPairs, pairVerdictSql } from "./title-pairs";

const text = (q: { strings: readonly string[] }) => q.strings.join("?").replace(/\s+/g, " ");

describe("allPairs", () => {
  it("lists each pair once, smaller first", () => {
    expect(allPairs([30, 10, 20, 10])).toEqual([[10, 20], [10, 30], [20, 30]]);
    expect(allPairs([5])).toEqual([]);
  });
});

describe("pairVerdictSql", () => {
  it("only ever adds 'distinct'", () => {
    const q = pairVerdictSql("u", [[2, 1]], "distinct");
    expect(text(q)).toMatch(/INSERT INTO title_pairs \(user_id, a, b, verdict\) VALUES \(\?, \?, \?, \?\) ON CONFLICT DO NOTHING/);
    expect(q.values).toEqual(["u", 1, 2, "distinct"]);
  });

  it("lets a series answer replace the pair's earlier one, through the partial index", () => {
    const q = pairVerdictSql("u", [[1, 2], [2, 1], [3, 3], [4, 1]], "not_series");
    expect(text(q)).toMatch(
      /ON CONFLICT \(user_id, a, b\) WHERE verdict <> 'distinct' DO UPDATE SET verdict = EXCLUDED.verdict, created_at = NOW\(\)/,
    );
    // Deduped (one statement may not update a row twice) and self-pairs dropped.
    expect(q.values).toEqual(["u", 1, 2, "not_series", "u", 1, 4, "not_series"]);
  });

  it("refuses an empty answer and a missing user", () => {
    expect(() => pairVerdictSql("u", [], "series")).toThrow();
    expect(() => pairVerdictSql("", [[1, 2]], "series")).toThrow();
  });
});
