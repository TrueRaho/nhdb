import { describe, expect, it } from "vitest";
import {
  FAVORITE_ORDER, FAVORITE_KINDS, MAX_FAVORITE_NAME, favoriteKey, favoriteName, filterHref, isFavoriteKind,
  readFilterParam,
} from "./favorite";

describe("favoriteName", () => {
  it("folds a name the way the collection stores entities", () => {
    expect(favoriteName("  Quill   Hoza ")).toBe("quill hoza");
    expect(favoriteName("ＱＵＩＬＬ")).toBe("quill"); // NFKC: full-width letters
  });

  it("refuses an empty or over-long name", () => {
    expect(favoriteName("   ")).toBeNull();
    expect(favoriteName("a".repeat(MAX_FAVORITE_NAME))).toBe("a".repeat(MAX_FAVORITE_NAME));
    expect(favoriteName("a".repeat(MAX_FAVORITE_NAME + 1))).toBeNull();
  });
});

describe("kinds", () => {
  it("lists every entity kind exactly once", () => {
    expect([...FAVORITE_ORDER].sort()).toEqual([...FAVORITE_KINDS].sort());
  });

  it("knows the five kinds and nothing else", () => {
    for (const kind of FAVORITE_KINDS) expect(isFavoriteKind(kind)).toBe(true);
    for (const v of ["artist", "languages", "", null, 1]) expect(isFavoriteKind(v)).toBe(false);
  });

  it("keys a name by kind, so one name can be a tag and an artist", () => {
    expect(favoriteKey("artists", "quill hoza")).not.toBe(favoriteKey("tags", "quill hoza"));
  });
});

describe("the /?filter= link", () => {
  it("round-trips names with spaces, colons and non-Latin letters", () => {
    for (const [kind, name] of [
      ["artists", "quill hoza"],
      ["tags", "female:big breasts"],
      ["parodies", "ほしぞら"],
      ["characters", "a & b / c?"],
    ] as const) {
      const href = filterHref(kind, name);
      expect(href.startsWith("/?filter=")).toBe(true);
      expect(readFilterParam(href.slice(1))).toEqual({ kind, name });
    }
  });

  it("folds a hand-typed name", () => {
    expect(readFilterParam("?filter=tags:Big%20Breasts")).toEqual({ kind: "tags", name: "big breasts" });
  });

  it("ignores anything that is not kind:name", () => {
    for (const search of ["", "?filter=", "?filter=quill", "?filter=languages:english", "?filter=tags:%20%20", "?add=42"]) {
      expect(readFilterParam(search)).toBeNull();
    }
  });
});
