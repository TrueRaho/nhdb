import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type RawQuery = { strings: readonly string[]; values: unknown[]; text?: string };
const { db, transaction, getTitlesByHashtags } = vi.hoisted(() => {
  const db = {
    $queryRaw: vi.fn<(q: RawQuery) => Promise<unknown[]>>(async () => []),
    $executeRaw: vi.fn<(q: RawQuery) => Promise<number>>(async () => 1),
    titlePair: { findMany: vi.fn<(args: unknown) => Promise<{ a: number; b: number }[]>>(async () => []) },
  };
  const transaction = vi.fn(async (fn: (tx: typeof db) => unknown) => fn(db));
  const getTitlesByHashtags = vi.fn(async (_userId: string, hashtags: number[]) =>
    hashtags.map((hashtag) => ({ hashtag })));
  return { db, transaction, getTitlesByHashtags };
});
vi.mock("./db", () => ({ prisma: { ...db, $transaction: transaction } }));
vi.mock("./titles", () => ({ getTitlesByHashtags }));
vi.mock("./mappers", () => ({
  dbTitleToItem: (t: { hashtag: number }) => ({ hashtag: t.hashtag, item: true }),
  galleryItems: (rows: { hashtag: number }[], series: Record<number, unknown> = {}) =>
    rows.map((t) => ({ hashtag: t.hashtag, item: true, ...(series[t.hashtag] ? { series: series[t.hashtag] } : {}) })),
}));
const { seriesIndex } = vi.hoisted(() => ({ seriesIndex: { current: { series: [] as number[][], of: {} as Record<number, number>, suggestions: [] as { members: number[]; links: [number, number][] }[], ordered: [] as number[] } } }));
vi.mock("./series", () => ({ getSeriesIndex: vi.fn(async () => seriesIndex.current) }));

import {
  DuplicateError, findSameWorks, getDuplicateGroups, getDuplicateHashtagGroups, getSeriesSuggestionGroups,
  markDistinct, mergeDuplicates,
} from "./duplicates";

const row = (hashtag: number, title_name: string, artists: string[] = ["kumo"], full_title = "") =>
  ({ hashtag, title_name, full_title, artists, groups: [] });

// One work saved twice (10, 20), its sequel (30), and somebody else's (40).
const COLLECTION = [
  row(10, "Tsuki no Niwa"),
  row(20, "Tsuki no Niwa | The Moonlit Garden"),
  row(30, "Tsuki no Niwa 2"),
  row(40, "Tsuki no Niwa", ["ame"]),
];

const sqlText = (q: RawQuery) => q.strings.join("?");

beforeEach(() => {
  vi.clearAllMocks();
  db.$queryRaw.mockResolvedValue([]);
  db.titlePair.findMany.mockResolvedValue([]);
});

describe("finding duplicates", () => {
  it("groups the user's titles and leaves out pairs ruled distinct", async () => {
    db.$queryRaw.mockResolvedValue(COLLECTION);
    expect(await getDuplicateHashtagGroups("user-a")).toEqual([[10, 20]]);
    expect(db.$queryRaw.mock.calls[0][0].values).toContain("user-a");
    expect(db.titlePair.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-a", verdict: "distinct" } }));

    db.titlePair.findMany.mockResolvedValue([{ a: 10, b: 20 }]);
    expect(await getDuplicateHashtagGroups("user-a")).toEqual([]);
  });

  it("hands the page the titles of each group", async () => {
    db.$queryRaw.mockResolvedValue(COLLECTION);
    expect(await getDuplicateGroups("user-a")).toEqual([[{ hashtag: 10, item: true }, { hashtag: 20, item: true }]]);
    expect(getTitlesByHashtags).toHaveBeenCalledWith("user-a", [10, 20]);
  });

  it("refuses to run without a user", async () => {
    await expect(getDuplicateHashtagGroups("")).rejects.toThrow(/user ID/);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("findSameWorks: the title being added", () => {
  const scraped = {
    source: "nhentai", source_id: "999", url: "https://nhentai.net/g/999/", title_name: "Tsuki no Niwa | The Moonlit Garden",
    full_title: "", image_link: "", pages: 30, uploaded_at: null, tags: [], characters: [], parodies: [],
    artists: [{ name: "kumo", link: "", total_works: 0 }], groups: [],
  };

  it("reads only titles crediting its people, not itself, and keeps the same work", async () => {
    db.$queryRaw.mockResolvedValue([row(10, "Tsuki no Niwa"), row(30, "Tsuki no Niwa 2")]);
    expect(await findSameWorks("user-a", scraped)).toEqual([{ hashtag: 10, item: true }]);
    const q = db.$queryRaw.mock.calls[0][0];
    expect(sqlText(q)).toMatch(/a\.artist_name IN/);
    expect(sqlText(q)).toMatch(/NOT \(t\.source = \? AND t\.source_id = \?\)/);
    expect(q.values).toEqual(expect.arrayContaining(["user-a", "kumo", "nhentai", "999"]));
  });

  it("does not read the collection for a title crediting nobody", async () => {
    expect(await findSameWorks("user-a", { ...scraped, artists: [] })).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("mergeDuplicates", () => {
  beforeEach(() => {
    db.$queryRaw.mockImplementation(async (q: RawQuery) => {
      const text = sqlText(q);
      if (text.includes("UPDATE titles t SET")) return [{ hashtag: 10 }];
      if (text.includes("DELETE FROM titles")) return [{ hashtag: 20 }];
      return COLLECTION;
    });
  });

  it("folds the group into the kept title under the user's lock, then deletes the rest", async () => {
    expect(await mergeDuplicates("user-a", 10, [20])).toEqual([20]);
    expect(transaction).toHaveBeenCalledOnce();
    const lock = db.$executeRaw.mock.calls[0][0];
    expect(sqlText(lock)).toMatch(/pg_advisory_xact_lock/);
    const writes = db.$queryRaw.mock.calls.map((c) => sqlText(c[0])).filter((t) => !t.includes("ARRAY(SELECT"));
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatch(/UPDATE titles t SET[\s\S]*read_count = t\.read_count \+ d\.reads/);
    expect(writes[1]).toMatch(/DELETE FROM titles/);
    expect(sqlText(db.$executeRaw.mock.calls[1][0])).toMatch(/UPDATE read_logs SET hashtag/);
  });

  it.each([
    ["a work and its sequel", 10, [30]],
    ["somebody else's title", 10, [40]],
    ["one title", 10, []],
    ["junk", 10, ["20"]],
  ])("refuses %s before writing anything", async (_label, keep, drop) => {
    await expect(mergeDuplicates("user-a", keep, drop)).rejects.toBeInstanceOf(DuplicateError);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("stops when the kept title is gone", async () => {
    db.$queryRaw.mockImplementation(async (q: RawQuery) => (sqlText(q).includes("UPDATE titles t SET") ? [] : COLLECTION));
    await expect(mergeDuplicates("user-a", 10, [20])).rejects.toThrow(/no longer in your collection/);
    expect(db.$queryRaw.mock.calls.some((c) => sqlText(c[0]).includes("DELETE FROM titles"))).toBe(false);
  });
});

describe("markDistinct", () => {
  it("remembers every pair of the group, smaller hashtag first", async () => {
    db.$queryRaw.mockResolvedValue([...COLLECTION, row(50, "Tsuki no Niwa")]);
    await markDistinct("user-a", [50, 20, 10]);
    const insert = db.$executeRaw.mock.calls[0][0];
    expect(sqlText(insert)).toMatch(/INSERT INTO title_pairs[\s\S]*ON CONFLICT DO NOTHING/);
    expect(insert.values).toEqual([
      "user-a", 10, 20, "distinct", "user-a", 10, 50, "distinct", "user-a", 20, 50, "distinct",
    ]);
  });

  it("refuses titles the page does not list as one work", async () => {
    db.$queryRaw.mockResolvedValue(COLLECTION);
    await expect(markDistinct("user-a", [10, 30])).rejects.toBeInstanceOf(DuplicateError);
    await expect(markDistinct("user-a", "10,20")).rejects.toBeInstanceOf(DuplicateError);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});

describe("getSeriesSuggestionGroups", () => {
  it("reads the suggested titles in reading order, marking those already in a series", async () => {
    seriesIndex.current = {
      series: [[30, 10]], of: { 30: 0, 10: 0 },
      suggestions: [{ members: [30, 10, 20], links: [[10, 20]] }], ordered: [],
    };
    expect(await getSeriesSuggestionGroups("user-a")).toEqual([[
      { hashtag: 30, item: true, series: { size: 2 } },
      { hashtag: 10, item: true, series: { size: 2 } },
      { hashtag: 20, item: true },
    ]]);
    seriesIndex.current = { series: [], of: {}, suggestions: [], ordered: [] };
    getTitlesByHashtags.mockClear();
    expect(await getSeriesSuggestionGroups("user-a")).toEqual([]);
    expect(getTitlesByHashtags).not.toHaveBeenCalled();
  });
});
