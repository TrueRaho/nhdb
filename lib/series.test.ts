import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));

type RawQuery = { strings: readonly string[]; values: unknown[] };
type Answer = { a: number; b: number; verdict: string };
const { db } = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn<(q: RawQuery) => Promise<unknown[]>>(async () => []),
    $executeRaw: vi.fn<(q: RawQuery) => Promise<number>>(async () => 1),
    titlePair: { findMany: vi.fn<(args: unknown) => Promise<Answer[]>>(async () => []) },
    title: {
      findFirst: vi.fn<(args: unknown) => Promise<{ hashtag: number } | null>>(async () => null),
      count: vi.fn<(args: unknown) => Promise<number>>(async () => 2),
    },
    seriesPosition: {
      findMany: vi.fn<(args: unknown) => Promise<{ hashtag: number; position: number }[]>>(async () => []),
      deleteMany: vi.fn<(args: unknown) => Promise<{ count: number }>>(async () => ({ count: 0 })),
    },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));
vi.mock("./db", () => ({ prisma: db }));

import { cacheTag } from "next/cache";
import {
  MAX_SERIES_PARTS, SeriesError, confirmSeries, countSeriesParts, getSeriesIndex, joinSeries, leaveSeries, moveSeriesPart,
  rejectSeries, resetSeriesOrder,
} from "./series";
import type { ScrapeResult } from "./scrape-payload";

const row = (hashtag: number, title_name: string, artists = ["kumo"]) =>
  ({ hashtag, title_name, full_title: "", uploaded_at: null, artists, groups: [] });

// A series of three (10, 20, 30), an arc that might belong to it (40), and
// somebody else's title of the same name (50).
const COLLECTION = [
  row(20, "Kaze no Oka 2"), row(10, "Kaze no Oka"), row(30, "Kaze no Oka 3"),
  row(40, "Kaze no Oka Shuugakuryokou Hen"), row(50, "Kaze no Oka 4", ["ame"]),
];

beforeEach(() => {
  vi.clearAllMocks();
  db.$queryRaw.mockResolvedValue(COLLECTION);
  db.titlePair.findMany.mockResolvedValue([]);
  db.title.findFirst.mockResolvedValue(null);
  db.title.count.mockResolvedValue(2);
  db.seriesPosition.findMany.mockResolvedValue([]);
});

describe("getSeriesIndex", () => {
  it("finds the collection's series under the dataset and series tags", async () => {
    const index = await getSeriesIndex("user-a");
    expect(index.series).toEqual([[10, 20, 30]]);
    expect(index.of).toEqual({ 10: 0, 20: 0, 30: 0 });
    expect(index.suggestions).toEqual([{ members: [10, 40, 20, 30], links: [[10, 40], [20, 40], [30, 40]] }]);
    expect(cacheTag).toHaveBeenCalledWith("dataset:user-a", "series:user-a");
    expect(db.titlePair.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-a", verdict: { in: ["series", "not_series"] } },
    }));
  });

  it("follows the stored answers", async () => {
    db.titlePair.findMany.mockResolvedValue([
      { a: 10, b: 40, verdict: "series" }, { a: 20, b: 40, verdict: "not_series" },
    ]);
    expect((await getSeriesIndex("user-a")).series).toEqual([[10, 40, 20, 30]]);
  });

  it("orders a series by the places the user gave its parts, and says which series have them", async () => {
    db.seriesPosition.findMany.mockResolvedValue([{ hashtag: 30, position: 0 }, { hashtag: 10, position: 1 }, { hashtag: 20, position: 2 }]);
    const index = await getSeriesIndex("user-a");
    expect(index.series).toEqual([[30, 10, 20]]);
    expect(index.ordered).toEqual([0]);
    expect(db.seriesPosition.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-a" } }));
    db.seriesPosition.findMany.mockResolvedValue([]);
    expect((await getSeriesIndex("user-a")).ordered).toEqual([]);
  });
});

describe("answers", () => {
  const stored = () => db.$executeRaw.mock.calls.map(([q]) => q.values);

  it("stores 'one series' and 'not a series' on the suggestion's links", async () => {
    await confirmSeries("user-a", [40, 30, 20, 10]);
    await rejectSeries("user-a", [10, 20, 30, 40]);
    expect(stored()).toEqual([
      ["user-a", 10, 40, "series", "user-a", 20, 40, "series", "user-a", 30, 40, "series"],
      ["user-a", 10, 40, "not_series", "user-a", 20, 40, "not_series", "user-a", 30, 40, "not_series"],
    ]);
  });

  it("answers only for a suggestion as the collection has it now", async () => {
    await expect(confirmSeries("user-a", [10, 40])).rejects.toBeInstanceOf(SeriesError);
    await expect(confirmSeries("user-a", [10])).rejects.toBeInstanceOf(SeriesError);
    await expect(rejectSeries("user-a", "10,40")).rejects.toBeInstanceOf(SeriesError);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it("takes a title out of its series for good", async () => {
    expect(await leaveSeries("user-a", 20)).toEqual([10, 30]);
    expect(stored()).toEqual([["user-a", 10, 20, "not_series", "user-a", 20, 30, "not_series"]]);
    // Its place meant something only among these parts.
    expect(db.seriesPosition.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { userId: "user-a", hashtag: 20 } });
    expect(db.$transaction).toHaveBeenCalledOnce();
    await expect(leaveSeries("user-a", 50)).rejects.toBeInstanceOf(SeriesError);
    await expect(leaveSeries("user-a", "20")).rejects.toBeInstanceOf(SeriesError);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

describe("joinSeries", () => {
  const stored = () => db.$executeRaw.mock.calls.map(([q]) => q.values);

  it("adds a title to the series of the title picked, as an answer with every part", async () => {
    expect(await joinSeries("user-a", 50, 20)).toEqual([10, 20, 30, 50]);
    expect(stored()).toEqual([["user-a", 10, 50, "series", "user-a", 20, 50, "series", "user-a", 30, 50, "series"]]);
    // It goes where its name puts it until it is moved.
    expect(db.seriesPosition.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { userId: "user-a", hashtag: 50 } });
    expect(db.$transaction).toHaveBeenCalledOnce();
    expect(db.title.count).toHaveBeenCalledWith({ where: { userId: "user-a", hashtag: { in: [50, 20] } } });
  });

  it("starts a series of two when the title picked is in none", async () => {
    expect(await joinSeries("user-a", 50, 40)).toEqual([40, 50]);
    expect(stored()).toEqual([["user-a", 40, 50, "series"]]);
  });

  it("takes a title out of the series it was in before it joins another", async () => {
    // 10 leaves 10-20-30 for 40 alone.
    expect(await joinSeries("user-a", 10, 40)).toEqual([40, 10]);
    expect(stored()).toEqual([
      ["user-a", 10, 20, "not_series", "user-a", 10, 30, "not_series"],
      ["user-a", 10, 40, "series"],
    ]);
  });

  it("refuses the same title, one already in that series, a title not in the library, or a series too long", async () => {
    await expect(joinSeries("user-a", 20, 20)).rejects.toBeInstanceOf(SeriesError);
    await expect(joinSeries("user-a", 20, 30)).rejects.toThrow("already one series");
    await expect(joinSeries("user-a", "50", 20)).rejects.toBeInstanceOf(SeriesError);
    db.title.count.mockResolvedValueOnce(1);
    await expect(joinSeries("user-a", 99, 20)).rejects.toThrow("no longer in your library");
    const many = Array.from({ length: MAX_SERIES_PARTS }, (_, i) => row(1000 + i, `Kaze no Oka ${i + 1}`));
    db.$queryRaw.mockResolvedValueOnce([...many, row(50, "Tsuki no Niwa")]);
    await expect(joinSeries("user-a", 50, 1000)).rejects.toThrow(`at most ${MAX_SERIES_PARTS}`);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});

describe("moveSeriesPart and resetSeriesOrder", () => {
  const stored = () => db.$executeRaw.mock.calls.map(([q]) => q.values);

  it("moves a part one place and stores the place of every part", async () => {
    expect(await moveSeriesPart("user-a", 20, -1)).toEqual([20, 10, 30]);
    expect(stored()).toEqual([["user-a", 20, 0, "user-a", 10, 1, "user-a", 30, 2]]);
    expect(await moveSeriesPart("user-a", 20, 1)).toEqual([10, 30, 20]);
  });

  it("moves from the order the user set", async () => {
    db.seriesPosition.findMany.mockResolvedValue([{ hashtag: 30, position: 0 }, { hashtag: 10, position: 1 }, { hashtag: 20, position: 2 }]);
    expect(await moveSeriesPart("user-a", 10, -1)).toEqual([10, 30, 20]);
  });

  it("refuses a move past either end, a title in no series, or a bad direction", async () => {
    await expect(moveSeriesPart("user-a", 10, -1)).rejects.toThrow("already first");
    await expect(moveSeriesPart("user-a", 30, 1)).rejects.toThrow("already last");
    await expect(moveSeriesPart("user-a", 40, 1)).rejects.toThrow("no longer part of a series");
    await expect(moveSeriesPart("user-a", 20, 2)).rejects.toBeInstanceOf(SeriesError);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it("forgets the places of every part of the series", async () => {
    await resetSeriesOrder("user-a", 30);
    expect(db.seriesPosition.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { userId: "user-a", hashtag: { in: [10, 20, 30] } } });
    await expect(resetSeriesOrder("user-a", 40)).rejects.toBeInstanceOf(SeriesError);
  });
});

describe("countSeriesParts", () => {
  const scraped = (title_name: string, artists = ["kumo"]): ScrapeResult => ({
    source: "nhentai", source_id: "99", url: "https://nhentai.net/g/99/", title_name, image_link: "", pages: 20,
    uploaded_at: null, tags: [], artists: artists.map((name) => ({ name, link: "", total_works: 0 })),
    groups: [], characters: [], parodies: [],
  });

  it("counts the saved parts of the series the new title continues", async () => {
    db.$queryRaw.mockResolvedValue(COLLECTION.filter((r) => r.hashtag !== 50));
    expect(await countSeriesParts("user-a", scraped("Kaze no Oka 4"))).toBe(3);
    // Only titles crediting its people were read.
    expect(db.$queryRaw.mock.calls[0][0].values).toEqual(expect.arrayContaining(["user-a", "kumo", "nhentai", "99"]));
  });

  it("does not count the title itself on a re-scrape", async () => {
    db.title.findFirst.mockResolvedValue({ hashtag: 30 });
    // The lookup leaves the saved copy out; the series index still holds it.
    db.$queryRaw
      .mockResolvedValueOnce(COLLECTION.filter((r) => r.hashtag !== 30 && r.hashtag !== 50))
      .mockResolvedValueOnce(COLLECTION);
    expect(await countSeriesParts("user-a", scraped("Kaze no Oka 3"))).toBe(2);
  });

  it("counts the series for a translation of one of its parts", async () => {
    // Also one work with #10, which the add flow warns about separately.
    db.$queryRaw.mockResolvedValueOnce(COLLECTION.filter((r) => r.hashtag !== 50)).mockResolvedValueOnce(COLLECTION);
    expect(await countSeriesParts("user-a", scraped("Kaze no Oka | The Windy Hill"))).toBe(3);
  });

  it("is 0 for a title crediting nobody or starting no series", async () => {
    expect(await countSeriesParts("user-a", scraped("Kaze no Oka 4", []))).toBe(0);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(await countSeriesParts("user-a", scraped("Tsuki no Niwa"))).toBe(0);
  });
});
