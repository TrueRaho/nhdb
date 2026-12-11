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
    title: { findFirst: vi.fn<(args: unknown) => Promise<{ hashtag: number } | null>>(async () => null) },
  },
}));
vi.mock("./db", () => ({ prisma: db }));

import { cacheTag } from "next/cache";
import { SeriesError, confirmSeries, countSeriesParts, getSeriesIndex, leaveSeries, rejectSeries } from "./series";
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
    await expect(leaveSeries("user-a", 50)).rejects.toBeInstanceOf(SeriesError);
    await expect(leaveSeries("user-a", "20")).rejects.toBeInstanceOf(SeriesError);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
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
