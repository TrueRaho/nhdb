import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));
const db = vi.hoisted(() => ({
  favorite: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
  executeRaw: vi.fn(),
  queryRaw: vi.fn(),
}));
vi.mock("./db", () => ({
  prisma: {
    favorite: db.favorite,
    $queryRaw: db.queryRaw,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ favorite: db.favorite, $executeRaw: db.executeRaw }),
  },
}));

import { Prisma } from "./generated/prisma/client";
import { userWriteLockSql } from "./usage-budget";
import { FAVORITE_KINDS, FAVORITE_LIMIT, MAX_FAVORITE_LINKS, type FavoriteKind } from "./favorite";
import {
  FavoriteError, listFavorites, removeFavorite, saveFavorite, saveFavoriteFromLink, starFavorite,
} from "./favorites";

const USER = "alice";

// The collection's entities, as the raw reads see them.
type Entity = { kind: FavoriteKind; name: string; link: string; titles: number };
let collection: Entity[] = [];
const queries: Prisma.Sql[] = [];

async function fakeQuery(strings: TemplateStringsArray, ...values: unknown[]) {
  const q = Prisma.sql(strings, ...values);
  queries.push(q);
  if (q.sql.includes("UNION ALL")) {
    // entityAt: is any entity's stored page this address?
    const candidates = q.values.filter((v): v is string => typeof v === "string" && v.startsWith("http"));
    const hit = collection.find((e) => candidates.includes(e.link));
    return hit ? [{ kind: hit.kind, name: hit.name }] : [];
  }
  // collectionEntities: one kind's rows for some names.
  const kind = FAVORITE_KINDS.find((k) => q.sql.includes(`FROM ${k} e`));
  const names = q.values.slice(1);
  return collection
    .filter((e) => e.kind === kind && names.includes(e.name))
    .map(({ name, link, titles }) => ({ name, link, titles }));
}

beforeEach(() => {
  vi.resetAllMocks();
  collection = [];
  queries.length = 0;
  db.favorite.findMany.mockResolvedValue([]);
  db.favorite.findUnique.mockResolvedValue(null);
  db.favorite.count.mockResolvedValue(0);
  db.favorite.deleteMany.mockResolvedValue({ count: 0 });
  db.executeRaw.mockResolvedValue(0);
  db.queryRaw.mockImplementation(fakeQuery);
});

afterEach(() => {
  // Every raw read is the caller's own.
  for (const q of queries) expect(q.values).toContain(USER);
});

const created = () => db.favorite.create.mock.calls.map(([args]) => args.data);
const updated = () => db.favorite.update.mock.calls.map(([args]) => args.data.links);

describe("saveFavorite", () => {
  it("creates a favourite under the caller, folded, after taking the user's write lock", async () => {
    await saveFavorite(USER, "artists", "  Quill  Hoza ", "https://some-gallery.net/artist/quill-hoza/");
    expect(db.executeRaw).toHaveBeenCalledExactlyOnceWith(userWriteLockSql(USER));
    expect(db.executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.favorite.findUnique.mock.invocationCallOrder[0]);
    expect(db.favorite.findUnique).toHaveBeenCalledWith({
      where: { userId_kind_name: { userId: USER, kind: "artists", name: "quill hoza" } },
      select: { links: true },
    });
    expect(created()).toEqual([{
      userId: USER, kind: "artists", name: "quill hoza", links: ["https://some-gallery.net/artist/quill-hoza/"],
    }]);
  });

  it("keeps one page per site: a new page replaces that site's, www or not", async () => {
    db.favorite.findUnique.mockResolvedValue({
      links: ["https://some-gallery.net/artist/old-slug/", "https://another-gallery.org/tag/artist:quill+hoza"],
    });
    await saveFavorite(USER, "artists", "quill hoza", "https://www.some-gallery.net/artist/quill-hoza/");
    expect(db.favorite.create).not.toHaveBeenCalled();
    expect(updated()).toEqual([[
      "https://another-gallery.org/tag/artist:quill+hoza",
      "https://www.some-gallery.net/artist/quill-hoza/",
    ]]);
  });

  it("saves a name with no page", async () => {
    await saveFavorite(USER, "tags", "Glasses");
    expect(created()).toEqual([{ userId: USER, kind: "tags", name: "glasses", links: [] }]);
  });

  it("stops a new name at the cap, but still gives a saved one another page", async () => {
    db.favorite.count.mockResolvedValue(FAVORITE_LIMIT);
    await expect(saveFavorite(USER, "tags", "glasses")).rejects.toThrow(FavoriteError);
    expect(db.favorite.count).toHaveBeenCalledWith({ where: { userId: USER } });
    expect(db.favorite.create).not.toHaveBeenCalled();

    db.favorite.findUnique.mockResolvedValue({ links: [] });
    await saveFavorite(USER, "tags", "glasses", "https://some-gallery.net/tag/glasses/");
    expect(updated()).toEqual([["https://some-gallery.net/tag/glasses/"]]);
  });

  it(`refuses a site past the ${MAX_FAVORITE_LINKS}th`, async () => {
    db.favorite.findUnique.mockResolvedValue({
      links: Array.from({ length: MAX_FAVORITE_LINKS }, (_, i) => `https://gallery-${i}.net/artist/quill-hoza/`),
    });
    await expect(saveFavorite(USER, "artists", "quill hoza", "https://one-more.net/artist/quill-hoza/"))
      .rejects.toThrow(/sites per favourite/);
    expect(db.favorite.update).not.toHaveBeenCalled();
  });

  it("refuses what it cannot store before touching the database", async () => {
    for (const [kind, name, link] of [
      ["languages", "english", undefined],
      ["artists", "   ", undefined],
      ["artists", "quill hoza", "javascript:alert(1)"],
      ["artists", "quill hoza", "ftp://some-gallery.net/artist/quill-hoza"],
      ["artists", "quill hoza", "https://127.0.0.1/artist/quill-hoza"],
    ] as const) {
      await expect(saveFavorite(USER, kind, name, link)).rejects.toThrow(FavoriteError);
    }
    expect(db.executeRaw).not.toHaveBeenCalled();
  });
});

describe("starFavorite", () => {
  it("keeps the page the collection has for the name", async () => {
    collection = [{ kind: "artists", name: "quill hoza", link: "https://some-gallery.net/artist/quill-hoza/", titles: 3 }];
    await starFavorite(USER, "artists", "Quill Hoza");
    expect(queries[0].sql).toContain("FROM artists e");
    expect(created()).toEqual([{
      userId: USER, kind: "artists", name: "quill hoza", links: ["https://some-gallery.net/artist/quill-hoza/"],
    }]);
  });

  it("stars a name whose entity has no page, or is gone", async () => {
    collection = [{ kind: "tags", name: "glasses", link: "", titles: 1 }];
    await starFavorite(USER, "tags", "glasses");
    await starFavorite(USER, "tags", "full color");
    expect(created()).toEqual([
      { userId: USER, kind: "tags", name: "glasses", links: [] },
      { userId: USER, kind: "tags", name: "full color", links: [] },
    ]);
  });
});

describe("removeFavorite", () => {
  it("deletes the caller's row for the folded name", async () => {
    await removeFavorite(USER, "tags", "Big Breasts");
    expect(db.favorite.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: USER, kind: "tags", name: "big breasts" },
    });
  });

  it("does nothing for what cannot be a favourite", async () => {
    await removeFavorite(USER, "languages", "english");
    await removeFavorite(USER, "tags", "  ");
    expect(db.favorite.deleteMany).not.toHaveBeenCalled();
  });
});

describe("listFavorites", () => {
  it("shows saved pages first, adds the collection's for a site they miss, and counts titles", async () => {
    db.favorite.findMany.mockResolvedValue([
      {
        kind: "artists", name: "quill hoza",
        links: ["https://www.some-gallery.net/artist/quill-hoza/", "https://another-gallery.org/tag/artist:quill+hoza"],
      },
      { kind: "tags", name: "glasses", links: [] },
      { kind: "groups", name: "gone", links: ["javascript:alert(1)"] },
    ]);
    collection = [
      { kind: "artists", name: "quill hoza", link: "https://some-gallery.net/artist/48213/", titles: 4 },
      { kind: "tags", name: "glasses", link: "https://third-gallery.com/tag/glasses/", titles: 2 },
      { kind: "tags", name: "full color", link: "https://third-gallery.com/tag/full-color/", titles: 9 },
    ];
    expect(await listFavorites(USER)).toEqual([
      {
        kind: "artists", name: "quill hoza", titles: 4,
        links: [
          { site: "some-gallery.net", url: "https://www.some-gallery.net/artist/quill-hoza/" },
          { site: "another-gallery.org", url: "https://another-gallery.org/tag/artist:quill+hoza" },
        ],
      },
      { kind: "tags", name: "glasses", titles: 2, links: [{ site: "third-gallery.com", url: "https://third-gallery.com/tag/glasses/" }] },
      { kind: "groups", name: "gone", titles: 0, links: [] },
    ]);
    expect(db.favorite.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: USER } }));
    // One read per kind that has favourites, asking only for that kind's names.
    expect(queries.map((q) => [FAVORITE_KINDS.find((k) => q.sql.includes(`FROM ${k} e`)), q.values.slice(1)]))
      .toEqual(expect.arrayContaining([["artists", ["quill hoza"]], ["tags", ["glasses"]], ["groups", ["gone"]]]));
    expect(queries).toHaveLength(3);
  });

  it("reads nothing else when there are no favourites", async () => {
    expect(await listFavorites(USER)).toEqual([]);
    expect(db.queryRaw).not.toHaveBeenCalled();
  });
});

describe("saveFavoriteFromLink", () => {
  const add = (url: string, kind: FavoriteKind | "auto" = "auto", name = "") =>
    saveFavoriteFromLink(USER, { url, kind, name });

  it("reads the kind and name from the address on any site", async () => {
    expect(await add("https://some-gallery.net/artist/quill-hoza/")).toEqual({ kind: "artists", name: "quill hoza" });
    expect(await add("https://another-gallery.org/tag/female:big+breasts")).toEqual({ kind: "tags", name: "big breasts" });
    expect(created()).toEqual([
      { userId: USER, kind: "artists", name: "quill hoza", links: ["https://some-gallery.net/artist/quill-hoza/"] },
      { userId: USER, kind: "tags", name: "big breasts", links: ["https://another-gallery.org/tag/female:big+breasts"] },
    ]);
  });

  it("names a page the collection already stored, with or without its trailing slash", async () => {
    collection = [{ kind: "artists", name: "quill hoza", link: "https://some-gallery.net/artist/48213/", titles: 4 }];
    expect(await add("https://some-gallery.net/artist/48213")).toEqual({ kind: "artists", name: "quill hoza" });
    const at = queries.find((q) => q.sql.includes("UNION ALL"))!;
    expect(at.values).toEqual(expect.arrayContaining(["https://some-gallery.net/artist/48213", "https://some-gallery.net/artist/48213/"]));
  });

  it("takes what the user typed over everything it could read", async () => {
    expect(await add("https://some-gallery.net/artist/quill-hoza/", "groups", "Quill MBRT"))
      .toEqual({ kind: "groups", name: "quill mbrt" });
  });

  it("does not borrow a stored name of another kind", async () => {
    collection = [{ kind: "artists", name: "quill hoza", link: "https://some-gallery.net/artist/48213/", titles: 4 }];
    await expect(add("https://some-gallery.net/artist/48213/", "groups")).rejects.toThrow(/Could not read a name/);
  });

  it("asks for what it cannot read, and writes nothing", async () => {
    await expect(add("not a link")).rejects.toThrow(/web address/);
    await expect(add("javascript:alert(1)")).rejects.toThrow(/web address/);
    await expect(add("https://some-gallery.net/")).rejects.toThrow(/Could not tell what this page is/);
    await expect(add("https://some-gallery.net/g/4242/")).rejects.toThrow(/Could not tell what this page is/);
    await expect(add("https://some-gallery.net/artist/48213/")).rejects.toThrow(/Could not read a name/);
    expect(db.favorite.create).not.toHaveBeenCalled();
    expect(db.favorite.update).not.toHaveBeenCalled();
  });

  it("lets the user name and place a page it cannot read", async () => {
    expect(await add("https://some-gallery.net/", "artists", "Quill Hoza")).toEqual({ kind: "artists", name: "quill hoza" });
  });
});
