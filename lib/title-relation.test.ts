import { describe, expect, it } from "vitest";
import {
  findSameWorkGroups, findSeries, fullTitlesMatch, nameCore, namesMatch, orderParts, placeOrdered, sameWork, seriesRelation,
  type WorkCandidate,
} from "./title-relation";

// Invented names in the shapes real sites print: "romaji | English", events
// and circles in brackets, parts as numbers, part words or volume names.

describe("namesMatch: one work", () => {
  it.each([
    ["Tsuki no Niwa", "Tsuki no Niwa"],
    ["Tsuki no Niwa", "TSUKI NO NIWA!"],
    // The original, and its translation that adds an English half.
    ["Tsuki no Niwa", "Tsuki no Niwa | The Moonlit Garden"],
    ["Tsuki no Niwa | The Moonlit Garden", "Tsuki no Niwa | Garden of the Moon"],
    // The display name of one upload still carries its brackets.
    ["(C99) [Circle (Artist)] Tsuki no Niwa (Original) [English]", "Tsuki no Niwa"],
    // A long name that one upload writes with an extra word.
    ["Hoshi no Furu Yoru ni Kimi to Aruku Michi", "Hoshi no Furu Yoru ni Kimi to Aruku Michi Full"],
  ])("%s ≈ %s", (a, b) => {
    expect(namesMatch(a, b)).toBe(true);
  });
});

describe("namesMatch: parts of one story are different works", () => {
  it.each([
    ["Tsuki no Niwa", "Tsuki no Niwa 2"],
    ["Tsuki no Niwa 2", "Tsuki no Niwa 3"],
    ["Tsuki no Niwa | The Moonlit Garden 1", "Tsuki no Niwa | The Moonlit Garden 2"],
    ["Tsuki no Niwa II", "Tsuki no Niwa III"],
    ["Tsuki no Niwa Zenpen", "Tsuki no Niwa Kouhen"],
    ["Tsuki no Niwa Jou", "Tsuki no Niwa Ge"],
    ["Tsuki no Niwa", "Tsuki no Niwa After"],
    // A long title with one word swapped: a series named after months.
    ["Yukemuri Onsen Ryokou Sanpaku Yokka no Tabi Kisaragi", "Yukemuri Onsen Ryokou Sanpaku Yokka no Tabi Yayoi"],
    // Not enough in common.
    ["Tsuki no Niwa", "Hoshi no Niwa"],
  ])("%s ≠ %s", (a, b) => {
    expect(namesMatch(a, b)).toBe(false);
  });
});

describe("fullTitlesMatch: what the display name drops", () => {
  it("tells chapters apart by their bracketed part", () => {
    expect(fullTitlesMatch("[Circle] Tsuki no Niwa (1) [English]", "[Circle] Tsuki no Niwa (2) [English]")).toBe(false);
    expect(fullTitlesMatch("Tsuki no Niwa (Zenpen) (Original)", "Tsuki no Niwa (Kouhen) (Original)")).toBe(false);
    expect(fullTitlesMatch("Tsuki no Niwa", "Tsuki no Niwa (Zero)")).toBe(false);
    expect(fullTitlesMatch("Tsuki no Niwa (Vol. 2)", "Tsuki no Niwa (Vol. 3)")).toBe(false);
  });

  it("tells releases at different events apart", () => {
    expect(fullTitlesMatch("(C86) [Circle] Tsuki no Niwa", "(C88) [Circle] Tsuki no Niwa")).toBe(false);
  });

  it("lets languages, scanlators, parodies and magazines differ", () => {
    expect(fullTitlesMatch(
      "(C92) [Circle (Artist)] Tsuki no Niwa (Original)",
      "(C92) [Circle (Artist)] Tsuki no Niwa | The Moonlit Garden (Original) [English] [Some Scans] [Digital]",
    )).toBe(true);
    expect(fullTitlesMatch("[Artist] Tsuki no Niwa (COMIC Something 2020-05)", "[Artist] Tsuki no Niwa [English]")).toBe(true);
  });

  it("decides nothing without both full titles", () => {
    expect(fullTitlesMatch("", "Tsuki no Niwa (2)")).toBe(true);
    expect(fullTitlesMatch(undefined, undefined)).toBe(true);
  });
});

describe("sameWork", () => {
  it("needs the names and the full titles to agree", () => {
    const one = { titleName: "Tsuki no Niwa", fullTitle: "[Circle] Tsuki no Niwa (1) [English]" };
    expect(sameWork(one, { titleName: "Tsuki no Niwa", fullTitle: "[Circle] Tsuki no Niwa (1)" })).toBe(true);
    expect(sameWork(one, { titleName: "Tsuki no Niwa", fullTitle: "[Circle] Tsuki no Niwa (2) [English]" })).toBe(false);
    // Rows saved before full titles were kept: the names alone decide.
    expect(sameWork({ titleName: "Tsuki no Niwa" }, { titleName: "Tsuki no Niwa", fullTitle: "" })).toBe(true);
  });
});

describe("nameCore", () => {
  it("drops bracket groups at either end only", () => {
    expect(nameCore("(C99) [Circle (Artist)] Tsuki (no) Niwa (Original) [English] {Scans}")).toBe("Tsuki (no) Niwa");
    expect(nameCore("【Special】 Tsuki no Niwa")).toBe("Tsuki no Niwa");
  });
});

const title = (
  hashtag: number, titleName: string,
  more: { artists?: string[]; groups?: string[]; fullTitle?: string; uploadedAt?: number | null } = {},
): WorkCandidate => ({
  hashtag, titleName, fullTitle: more.fullTitle ?? "", artists: more.artists ?? [], groups: more.groups ?? [],
  uploadedAt: more.uploadedAt ?? null,
});

describe("findSameWorkGroups", () => {
  it("groups one work's copies among titles sharing an artist or a group", () => {
    const titles = [
      title(10, "Tsuki no Niwa", { artists: ["kumo"] }),
      title(20, "Tsuki no Niwa | The Moonlit Garden", { artists: ["kumo"] }),
      title(30, "Tsuki no Niwa 2", { artists: ["kumo"] }),
      title(40, "Hoshi no Niwa", { groups: ["sora circle"] }),
      title(50, "Hoshi no Niwa", { groups: ["sora circle"] }),
      // The same name by somebody else is somebody else's work.
      title(60, "Tsuki no Niwa", { artists: ["ame"] }),
    ];
    expect(findSameWorkGroups(titles)).toEqual([[10, 20], [40, 50]]);
  });

  it("does not take an artist and a group of the same name for one person", () => {
    const titles = [
      title(1, "Tsuki no Niwa", { artists: ["kumo"] }),
      title(2, "Tsuki no Niwa", { groups: ["kumo"] }),
    ];
    expect(findSameWorkGroups(titles)).toEqual([]);
  });

  it("compares titles crediting nobody with each other, more strictly", () => {
    const titles = [
      title(1, "Kaze no Fuku Oka de"),
      title(2, "Kaze no Fuku Oka de Full"), // 5 of 6 words: enough with shared credits, not without
      title(3, "Kaze no Fuku Oka de"),
      title(4, "Kaze no Fuku Oka de Full", { artists: ["kumo"] }),
      title(5, "Kaze no Fuku Oka de", { artists: ["kumo"] }),
    ];
    expect(findSameWorkGroups(titles)).toEqual([[1, 3], [4, 5]]);
  });

  it("keeps apart what the user ruled out, but not what joins through another copy", () => {
    const titles = [10, 20, 30].map((h) => title(h, "Tsuki no Niwa", { artists: ["kumo"] }));
    expect(findSameWorkGroups(titles, [[20, 10]])).toEqual([[10, 20, 30]]);
    expect(findSameWorkGroups(titles.slice(0, 2), [[20, 10]])).toEqual([]);
  });

  it("uses the full titles where they are known", () => {
    const titles = [
      title(1, "Tsuki no Niwa", { artists: ["kumo"], fullTitle: "[kumo] Tsuki no Niwa (1) [English]" }),
      title(2, "Tsuki no Niwa", { artists: ["kumo"], fullTitle: "[kumo] Tsuki no Niwa (2) [English]" }),
      title(3, "Tsuki no Niwa", { artists: ["kumo"], fullTitle: "[kumo] Tsuki no Niwa (1)" }),
    ];
    expect(findSameWorkGroups(titles)).toEqual([[1, 3]]);
  });
});

describe("sameWork: names with no words", () => {
  it("never takes two names of only symbols for one work", () => {
    expect(namesMatch("♡♡♡", "☆☆☆")).toBe(false);
  });
});

describe("seriesRelation", () => {
  const rel = (a: string, b: string, fa = "", fb = "") =>
    seriesRelation({ titleName: a, fullTitle: fa }, { titleName: b, fullTitle: fb });

  it("puts parts whose names differ only by part words in one series", () => {
    expect(rel("Kaze no Oka", "Kaze no Oka 2")).toBe("series");
    expect(rel("Kaze no Oka 2", "Kaze no Oka 3")).toBe("series");
    expect(rel("Kaze no Oka II", "Kaze no Oka III")).toBe("series");
    expect(rel("Kaze no Oka Zenpen", "Kaze no Oka Kouhen")).toBe("series");
    expect(rel("Kaze no Oka", "Kaze no Oka After")).toBe("series");
    expect(rel("Onsen Ryokou Kisaragi", "Onsen Ryokou Yayoi")).toBe("series");
    // The part number lives in the printed title only.
    expect(rel("Kaze no Oka", "Kaze no Oka", "[kumo] Kaze no Oka (1) [English]", "[kumo] Kaze no Oka (2)")).toBe("series");
  });

  it("says one work for one work, before any series", () => {
    expect(rel("Kaze no Oka", "Kaze no Oka | The Windy Hill")).toBe("same");
  });

  it("only offers looser likenesses", () => {
    // One name holds the other.
    expect(rel("Kaze no Oka", "Kaze no Oka Shuugakuryokou Hen")).toBe("maybe");
    // A word swapped in a longer name.
    expect(rel("Hoshi no Michi de Aou", "Hoshi no Michi de Wakareru")).toBe("maybe");
    // One release sold at two events: the same words, a different event.
    expect(rel("Kaze no Oka", "Kaze no Oka", "(C90) Kaze no Oka", "(C92) Kaze no Oka")).toBe("maybe");
  });

  it("leaves unrelated names alone, and a name of one word", () => {
    expect(rel("Kaze no Oka", "Tsuki no Niwa")).toBeNull();
    expect(rel("Kaze", "Kaze 2")).toBeNull();
  });
});

describe("orderParts", () => {
  const order = (...names: [number, string, string?, number?][]) =>
    orderParts(names.map(([h, n, f, up]) => title(h, n, { fullTitle: f ?? "", uploadedAt: up ?? null }))).map((t) => t.hashtag);

  it("orders by the part words: none first, numbers, part names, months, after-stories last", () => {
    expect(order([1, "Kaze no Oka 3"], [2, "Kaze no Oka"], [3, "Kaze no Oka After"], [4, "Kaze no Oka 2"])).toEqual([2, 4, 1, 3]);
    expect(order([1, "Kaze no Oka Kouhen"], [2, "Kaze no Oka Chuuhen"], [3, "Kaze no Oka Zenpen"])).toEqual([3, 2, 1]);
    expect(order([1, "Onsen Yayoi"], [2, "Onsen Kisaragi"], [3, "Onsen Mutsuki"])).toEqual([3, 2, 1]);
    expect(order([1, "Kaze no Oka III"], [2, "Kaze no Oka II"])).toEqual([2, 1]);
  });

  it("reads part numbers printed only in the full title, and ignores magazine issues", () => {
    expect(order(
      [1, "Kaze no Oka", "[kumo] Kaze no Oka (2) (COMIC Kaze 2019-03)"],
      [2, "Kaze no Oka", "[kumo] Kaze no Oka (1) (COMIC Kaze 2019-05)"],
    )).toEqual([2, 1]);
  });

  it("sets aside part words every part shares, such as a particle", () => {
    expect(order([1, "Ore ni Makasete 2"], [2, "Ore ni Makasete"])).toEqual([2, 1]);
  });

  it("breaks ties by upload date, unknown dates last, then by hashtag", () => {
    expect(order([5, "Kaze no Oka", "", 200], [3, "Kaze no Oka", "", 100], [4, "Kaze no Oka"], [2, "Kaze no Oka"])).toEqual([3, 5, 2, 4]);
  });

  it("keeps the places the user moved parts to", () => {
    const parts = [title(1, "Kaze no Oka"), title(2, "Kaze no Oka 2"), title(3, "Kaze no Oka 3")];
    const moved = new Map([[3, 0], [1, 1], [2, 2]]);
    expect(orderParts(parts, undefined, moved).map((t) => t.hashtag)).toEqual([3, 1, 2]);
    // No stored places: the automatic order.
    expect(orderParts(parts, undefined, new Map()).map((t) => t.hashtag)).toEqual([1, 2, 3]);
  });
});

describe("placeOrdered", () => {
  const ids = (...hs: number[]) => hs.map((hashtag) => ({ hashtag }));
  const place = (auto: number[], order: [number, number][]) =>
    placeOrdered(ids(...auto), new Map(order)).map((t) => t.hashtag);

  it("puts a part that joined later where the automatic order puts it among the placed ones", () => {
    // The user ordered 30, 10, 20; 25 joined later and follows 20 by its name.
    expect(place([10, 20, 25, 30], [[30, 0], [10, 1], [20, 2]])).toEqual([30, 10, 20, 25]);
    // A newcomer the names put before every placed part goes first.
    expect(place([5, 10, 20], [[20, 0], [10, 1]])).toEqual([5, 20, 10]);
    // Several newcomers after one part keep their automatic order.
    expect(place([10, 11, 12, 20], [[20, 0], [10, 1]])).toEqual([20, 10, 11, 12]);
  });

  it("ignores places of titles that are not among the parts", () => {
    expect(place([1, 2], [[9, 0]])).toEqual([1, 2]);
  });
});

describe("findSeries", () => {
  const kumo = (h: number, name: string) => title(h, name, { artists: ["kumo"] });

  it("groups parts sharing an artist or a group, in reading order", () => {
    const titles = [
      kumo(30, "Kaze no Oka 2"), kumo(10, "Kaze no Oka 3"), kumo(20, "Kaze no Oka"),
      // Somebody else's, and a title crediting nobody.
      title(40, "Kaze no Oka 4", { artists: ["ame"] }), title(50, "Kaze no Oka 5"),
      kumo(60, "Tsuki no Niwa"),
    ];
    expect(findSeries(titles)).toEqual({ series: [[20, 30, 10]], suggestions: [] });
  });

  it("offers looser likenesses, joining whole series, with the links an answer is stored on", () => {
    const titles = [kumo(1, "Kaze no Oka"), kumo(2, "Kaze no Oka 2"), kumo(3, "Kaze no Oka Shuugakuryokou Hen")];
    const { series, suggestions } = findSeries(titles);
    expect(series).toEqual([[1, 2]]);
    // An arc with no number sits among the unnumbered parts, by upload date.
    expect(suggestions).toEqual([{ members: [1, 3, 2], links: [[1, 3], [2, 3]] }]);
  });

  it("follows the user's answers", () => {
    const titles = [kumo(1, "Kaze no Oka"), kumo(2, "Kaze no Oka 2"), kumo(3, "Kaze no Oka Shuugakuryokou Hen")];
    // "One series" joins the suggestion; "not a series" drops it.
    expect(findSeries(titles, { series: [[1, 3], [2, 3]] })).toEqual({ series: [[1, 3, 2]], suggestions: [] });
    expect(findSeries(titles, { notSeries: [[3, 1], [2, 3]] })).toEqual({ series: [[1, 2]], suggestions: [] });
    // "Not part of this series" takes a title out of a series the names made.
    expect(findSeries(titles, { notSeries: [[1, 2], [1, 3]] })).toEqual({
      series: [], suggestions: [{ members: [3, 2], links: [[2, 3]] }],
    });
  });

  it("joins titles the user put in one series even when the names have nothing in common", () => {
    const titles = [kumo(1, "Kaze no Oka"), title(2, "Hoshi no Michi", { artists: ["ame"] }), title(3, "Tsuki no Niwa")];
    expect(findSeries(titles, { series: [[1, 2], [2, 3]] }).series).toEqual([[1, 2, 3]]);
  });

  it("orders a series by the places the user gave its parts", () => {
    const titles = [kumo(1, "Kaze no Oka"), kumo(2, "Kaze no Oka 2"), kumo(3, "Kaze no Oka 3")];
    expect(findSeries(titles, { order: new Map([[2, 0], [3, 1], [1, 2]]) }).series).toEqual([[2, 3, 1]]);
  });

  it("keeps one work's copies out of each other's series, but in the series of its parts", () => {
    const titles = [kumo(1, "Kaze no Oka"), kumo(2, "Kaze no Oka | The Windy Hill"), kumo(3, "Kaze no Oka 2")];
    expect(findSeries(titles).series).toEqual([[1, 2, 3]]);
    expect(findSeries(titles.slice(0, 2)).series).toEqual([]);
  });
});
