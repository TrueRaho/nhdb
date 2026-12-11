import { describe, expect, it } from "vitest";
import { buildSearchIndex, editDistance, normalizeText, queryWords, searchTitles, typoBudget } from "./search";

// Synthetic collection: title text as lib/titles.ts assembles it (title, custom
// name, site, artists, groups, parodies, characters, tags).
const index = buildSearchIndex([
  { hashtag: 1, text: "Summer Story (C95) [Circle A] nhentai artist one naruto hinata hyuga big breasts glasses" },
  { hashtag: 2, text: "Classes Begin hentaifox artist two sole female schoolgirl uniform" },
  { hashtag: 3, text: "ポケモン の 本 pururin pokémon pikachu" },
  { hashtag: 4, text: "Re:Zero Afterword Custom Name nhentai artist one re zero kara hajimeru isekai seikatsu emilia" },
  { hashtag: 5, text: "Ｆｕｌｌ Ｗｉｄｔｈ Title nhentai teacher" },
]);
const find = (q: string, extra?: Record<string, number[]>) => searchTitles(index, q, extra)?.sort((a, b) => a - b) ?? null;

describe("normalizeText", () => {
  it("folds case, accents, full-width forms and punctuation", () => {
    expect(normalizeText("Pokémon: Ｆｕｌｌ—Width!")).toBe("pokemon full width");
    expect(normalizeText("  Re:Zero  ")).toBe("re zero");
  });

  it("keeps Japanese voicing marks, which change the word", () => {
    expect(normalizeText("が")).toBe("が");
    expect(normalizeText("が")).not.toBe(normalizeText("か"));
  });
});

describe("queryWords", () => {
  it("splits, dedupes and caps the query", () => {
    expect(queryWords("Big  big BREASTS!")).toEqual(["big", "breasts"]);
    expect(queryWords("a b c d e f g h i j")).toHaveLength(8);
    expect(queryWords(" ?! ")).toEqual([]);
  });
});

describe("typo budget and distance", () => {
  it("follows Meilisearch's thresholds, and never for numbers or Japanese", () => {
    expect(typoBudget("milf")).toBe(0);
    expect(typoBudget("naruto")).toBe(1);
    expect(typoBudget("schoolgirl")).toBe(2);
    expect(typoBudget("123456789")).toBe(0);
    expect(typoBudget("c95c95c95")).toBe(0);
    expect(typoBudget("ポケモンポケモン")).toBe(0);
  });

  it("counts a swap of neighbours as one edit and stops past the limit", () => {
    expect(editDistance("naurto", "naruto", 1)).toBe(1);
    expect(editDistance("kitten", "sitting", 3)).toBe(3);
    expect(editDistance("abcdef", "uvwxyz", 1)).toBe(2);
  });
});

describe("searchTitles", () => {
  it("matches every word, each in any field", () => {
    expect(find("naruto hinata")).toEqual([1]);
    expect(find("hinata naruto")).toEqual([1]);
    expect(find("artist one")).toEqual([1, 4]);
    expect(find("artist one emilia")).toEqual([4]);
    expect(find("naruto emilia")).toEqual([]);
  });

  it("forgives case, accents, punctuation and full-width text", () => {
    expect(find("POKEMON")).toEqual([3]);
    expect(find("re zero")).toEqual([4]);
    expect(find("re:zero")).toEqual([4]);
    expect(find("full width")).toEqual([5]);
    expect(find("(c95)")).toEqual([1]);
  });

  it("finds words run together and words still being typed", () => {
    expect(find("bigbreasts")).toEqual([1]);
    expect(find("rezero")).toEqual([4]);
    expect(find("schoolg")).toEqual([2]);
  });

  it("finds Japanese by substring", () => {
    expect(find("ポケモン")).toEqual([3]);
    expect(find("本")).toEqual([3]);
  });

  it("forgives typos, but only for a word with no exact match", () => {
    expect(find("naurto")).toEqual([1]); // swapped letters
    expect(find("emila")).toEqual([4]); // one missing
    expect(find("schoolgrl unifrom")).toEqual([2]); // one each, long words
    expect(find("teacher")).toEqual([5]);
    // "glasses" exists, so it is not also read as "classes".
    expect(find("glasses")).toEqual([1]);
    expect(find("hyugo")).toEqual([1]);
    expect(find("hyu")).toEqual([1]);
    // Words under 5 letters get no typo budget.
    expect(find("hyx")).toEqual([]);
  });

  it("does not let numbers drift", () => {
    expect(find("c96")).toEqual([]);
  });

  it("searches extra names, such as ghost tags, the same way", () => {
    expect(find("netorare", { netorare: [2] })).toEqual([2]);
    expect(find("netorrare", { netorare: [2] })).toEqual([2]);
    expect(find("netorare schoolgirl", { netorare: [1, 2] })).toEqual([2]);
  });

  it("is null for a query without words", () => {
    expect(find(" -- ")).toBeNull();
  });
});
