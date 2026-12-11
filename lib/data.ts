import { seedFromString } from "./cover-art";
import { refKey, refLabel, type TitleKey } from "./sources";

// Client-facing shape of a title, produced by lib/mappers.ts from DB rows.
export type Item = {
  /**
   * The collection's key for the title. For nhentai it is the gallery id; a
   * title from another site gets one on first save (>= 1e9), so a scraped
   * preview that is not saved yet carries 0.
   */
  hashtag: number;
  /** Where the title comes from: its site (host name or legacy key) — see lib/sources.ts. */
  source: string;
  sourceId: string;
  /** The page the title is read at, on its site. */
  url: string;
  titleName: string;
  /**
   * The whole printed title — event, circle, magazine issue, language — when
   * it says more than titleName; "" otherwise (and on rows saved before it
   * was kept, until re-scraped).
   */
  fullTitle?: string;
  alterName: string;
  imageLink: string;
  pages: number;
  /** Days since upload, or null when the site does not say. */
  uploadedAt: number | null;
  addedAt: number;
  readCount: number;
  lastReadAt: number | null;
  tags: string[];
  artists: string[];
  groups: string[];
  parodies: string[];
  characters: string[];
  /** The title's series (lib/series.ts), when it is a part of one; only on gallery results. */
  series?: SeriesBadge;
};

/** What a gallery card says about its series. */
export type SeriesBadge = {
  /** Parts in the collection. */
  size: number;
  /** Parts the query matched, when the series is folded into this one card. */
  matching?: number;
};

type Sourced = Pick<Item, "source" | "sourceId">;

export const itemRef = (item: Sourced): TitleKey => ({ source: item.source, id: item.sourceId });

/** "#177013" for nhentai (as ever), "hitomi 1234567" for the rest. */
export const itemLabel = (item: Sourced): string => refLabel(itemRef(item));

/** The add flow's note on a title that continues a series of the collection (lib/series.ts). */
export function seriesPartsHint(parts: number): string {
  return `continues a series: ${parts} ${parts === 1 ? "part" : "parts"} already in your library`;
}

/** The count a preview answered, or 0 for anything that is not one. */
export const seriesPartsOf = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;

/** A title already in the collection, named for the add flow's "same work" warning: id, custom name, pages. */
export function sameWorkLabel(item: Item): string {
  const name = item.alterName ? ` “${item.alterName}”` : "";
  return `${itemLabel(item)}${name} · ${item.pages}p`;
}

/** The title's page on its own site. */
export const itemUrl = (item: Pick<Item, "url">): string => item.url;

/** Stable per-title identity for the client (job keys, dedup across a save). */
export const itemKey = (item: Sourced): string => refKey(itemRef(item));

/**
 * What /api/scrape is asked for to re-scrape a saved title: its page address.
 * A key ("3hentai.net:612345") names a title, but only the seven legacy sites'
 * keys can be turned back into an address — the rest would be refused.
 */
export const scrapeInputOf = (item: Sourced & Pick<Item, "url">): string => item.url || itemKey(item);

/**
 * Seed for the procedural cover art. nhentai titles keep their hashtag seed
 * (so every existing cover looks as it did); other sites seed from the ref,
 * which — unlike their hashtag — is the same before and after the first save.
 */
export const coverSeed = (item: Pick<Item, "hashtag" | "source" | "sourceId">): number =>
  item.source === "nhentai" ? item.hashtag : seedFromString(itemKey(item));

/**
 * The parody a work that parodies nothing is filed under. Not a site rule: the
 * galleries that tag parodies (nhentai, E-Hentai and the sites that copy their
 * vocabulary) all write `parody:original` for an original work, and the write
 * boundary folds names to lowercase. So it is shown as "not a parody", kept out
 * of parody rankings and ghost peer groups, and stays filterable like any name.
 */
export const ORIGINAL_PARODY = "original";

export const isOriginalParody = (name: string): boolean => name === ORIGINAL_PARODY;

/** How a parody name reads in a list of parodies. */
export const parodyLabel = (name: string): string =>
  isOriginalParody(name) ? "original · not a parody" : name;
