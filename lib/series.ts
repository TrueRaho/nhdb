// Series: parts of one story saved as separate titles, which the gallery
// shows as one card (lib/titles.ts queryTitles) and the details as a strip.
// Which titles are parts of one series is decided by their names
// (lib/title-relation.ts findSeries) and the user's answers (title_pairs,
// migration 9f): "one series" and "not a series" on /duplicates' suggestions,
// "add to a series" and "not part of this series" in a title's details.
// Their order is the names' (orderParts) unless the user moved a part
// (series_positions, migration 9g).
//
// Computed, not stored: adding one part changes a series, and the names of
// a whole collection are compared in tens of milliseconds. Cached under
// `dataset` (every title write busts it) and `series` (the answers).

import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "./db";
import { datasetTag, seriesTag } from "./cache-tags";
import { readWorkCandidates } from "./work-candidates";
import { findSeries, seriesRelation, type SeriesSuggestion, type WorkCandidate } from "./title-relation";
import { pairVerdictSql, seriesPositionsSql } from "./title-pairs";
import { isHashtag } from "./utils";
import type { ScrapeResult } from "./scrape-payload";

/** The most titles one answer covers: a suggestion is rarely past 10. */
export const MAX_SUGGESTION = 50;

/** The most parts a series can be given by hand: past that, joining is refused. */
export const MAX_SERIES_PARTS = 200;

export class SeriesError extends Error {
  name = "ValidationError";
}

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new Error("A user ID is required to access the collection");
  }
}

export type SeriesIndex = {
  /** Each series' parts in reading order. */
  series: number[][];
  /** A part's series, as its index in `series`. */
  of: Record<number, number>;
  /** Titles that might be one series, for the user to answer. */
  suggestions: SeriesSuggestion[];
  /** Series (indexes into `series`) whose order the user set by moving a part. */
  ordered: number[];
};

async function buildSeriesIndex(userId: string): Promise<SeriesIndex> {
  const [titles, answers, places] = await Promise.all([
    readWorkCandidates(userId),
    prisma.titlePair.findMany({
      where: { userId, verdict: { in: ["series", "not_series"] } },
      select: { a: true, b: true, verdict: true },
    }),
    prisma.seriesPosition.findMany({ where: { userId }, select: { hashtag: true, position: true } }),
  ]);
  const pairs = (verdict: string) => answers.filter((p) => p.verdict === verdict).map((p) => [p.a, p.b] as const);
  const order = new Map(places.map((p) => [p.hashtag, p.position]));
  const found = findSeries(titles, { series: pairs("series"), notSeries: pairs("not_series"), order });
  const of: Record<number, number> = {};
  found.series.forEach((parts, i) => { for (const h of parts) of[h] = i; });
  const ordered = found.series.flatMap((parts, i) => (parts.some((h) => order.has(h)) ? [i] : []));
  return { series: found.series, of, suggestions: found.suggestions, ordered };
}

export async function getSeriesIndex(userId: string): Promise<SeriesIndex> {
  "use cache";
  assertUserId(userId);
  cacheTag(datasetTag(userId), seriesTag(userId));
  cacheLife("max");
  return buildSeriesIndex(userId);
}

/**
 * The suggestion the page showed, as the collection is now — read uncached,
 * like /duplicates' checks: an answer is stored on its likenesses, and a
 * stale page must not answer for titles it did not show.
 */
async function currentSuggestion(userId: string, hashtags: unknown): Promise<SeriesSuggestion> {
  const ids = Array.isArray(hashtags) ? [...new Set(hashtags.filter(isHashtag))].sort((a, b) => a - b) : [];
  if (ids.length < 2 || ids.length > MAX_SUGGESTION) throw new SeriesError("Pick the titles of one suggestion.");
  const { suggestions } = await buildSeriesIndex(userId);
  const found = suggestions.find((s) => {
    const members = [...s.members].sort((a, b) => a - b);
    return members.length === ids.length && members.every((h, i) => h === ids[i]);
  });
  if (!found) throw new SeriesError("These titles are no longer suggested as one series. Reload the page.");
  return found;
}

/** "One series": the likenesses that made the suggestion join its titles from now on. */
export async function confirmSeries(userId: string, hashtags: unknown): Promise<void> {
  assertUserId(userId);
  const { links } = await currentSuggestion(userId, hashtags);
  await prisma.$executeRaw(pairVerdictSql(userId, links, "series"));
}

/** "Not a series": the likenesses are never offered or used again. Series already formed stay. */
export async function rejectSeries(userId: string, hashtags: unknown): Promise<void> {
  assertUserId(userId);
  const { links } = await currentSuggestion(userId, hashtags);
  await prisma.$executeRaw(pairVerdictSql(userId, links, "not_series"));
}

/**
 * "Not part of this series": the title is never joined to the other parts
 * again. Returns the parts it left. A new title that is like both can bring
 * it back — that is new evidence, not the same question.
 */
export async function leaveSeries(userId: string, hashtag: unknown): Promise<number[]> {
  assertUserId(userId);
  if (!isHashtag(hashtag)) throw new SeriesError("Pick a title.");
  const index = await buildSeriesIndex(userId);
  const i = index.of[hashtag];
  if (i === undefined) throw new SeriesError("This title is no longer part of a series.");
  const others = index.series[i].filter((h) => h !== hashtag);
  await prisma.$transaction([
    prisma.$executeRaw(pairVerdictSql(userId, others.map((h) => [hashtag, h] as const), "not_series")),
    // Its place meant something only among these parts.
    prisma.seriesPosition.deleteMany({ where: { userId, hashtag } }),
  ]);
  return others;
}

/**
 * "Add to a series": `moving` becomes a part of `target`'s series — or the two
 * start one, when `target` is in none. The answer is stored with every part,
 * as "one series", so taking any one of them out later ("not part of this
 * series") does not take `moving` with it. A title already in another series
 * leaves it ("not a series" with its parts there): a title is a part of one
 * series. It joins without a place of its own, so it goes where its name puts
 * it until it is moved. Returns the series' parts, `moving` included.
 */
export async function joinSeries(userId: string, moving: unknown, target: unknown): Promise<number[]> {
  assertUserId(userId);
  if (!isHashtag(moving) || !isHashtag(target) || moving === target) throw new SeriesError("Pick another title.");
  const [index, found] = await Promise.all([
    buildSeriesIndex(userId),
    prisma.title.count({ where: { userId, hashtag: { in: [moving, target] } } }),
  ]);
  if (found !== 2) throw new SeriesError("That title is no longer in your library. Reload the page.");
  const s = index.of[target];
  const into = s === undefined ? [target] : index.series[s];
  if (into.includes(moving)) throw new SeriesError("These titles are already one series.");
  if (into.length >= MAX_SERIES_PARTS) throw new SeriesError(`A series holds at most ${MAX_SERIES_PARTS} titles.`);
  const own = index.of[moving];
  const from = own === undefined ? [] : index.series[own].filter((h) => h !== moving);
  await prisma.$transaction([
    ...(from.length > 0 ? [prisma.$executeRaw(pairVerdictSql(userId, from.map((h) => [moving, h] as const), "not_series"))] : []),
    prisma.$executeRaw(pairVerdictSql(userId, into.map((h) => [moving, h] as const), "series")),
    prisma.seriesPosition.deleteMany({ where: { userId, hashtag: moving } }),
  ]);
  return [...into, moving];
}

/**
 * Move a part one place earlier (-1) or later (+1) in its series. Every part
 * gets its place then, so the order holds as it is shown. Returns the parts in
 * their new order.
 */
export async function moveSeriesPart(userId: string, hashtag: unknown, step: unknown): Promise<number[]> {
  assertUserId(userId);
  if (!isHashtag(hashtag) || (step !== -1 && step !== 1)) throw new SeriesError("Pick a part and a direction.");
  const index = await buildSeriesIndex(userId);
  const i = index.of[hashtag];
  if (i === undefined) throw new SeriesError("This title is no longer part of a series.");
  const parts = [...index.series[i]];
  const at = parts.indexOf(hashtag);
  const to = at + step;
  if (to < 0 || to >= parts.length) throw new SeriesError(step < 0 ? "This part is already first." : "This part is already last.");
  [parts[at], parts[to]] = [parts[to], parts[at]];
  await prisma.$executeRaw(seriesPositionsSql(userId, parts));
  return parts;
}

/** "Automatic order": forget the places of the series' parts; their names order them again. */
export async function resetSeriesOrder(userId: string, hashtag: unknown): Promise<void> {
  assertUserId(userId);
  if (!isHashtag(hashtag)) throw new SeriesError("Pick a part.");
  const index = await buildSeriesIndex(userId);
  const i = index.of[hashtag];
  if (i === undefined) throw new SeriesError("This title is no longer part of a series.");
  await prisma.seriesPosition.deleteMany({ where: { userId, hashtag: { in: index.series[i] } } });
}

/**
 * How many titles of the collection are parts of the series the title being
 * added belongs to — asked after a scrape, like lib/duplicates.ts
 * findSameWorks, from the titles crediting its people. 0 when it starts none.
 */
export async function countSeriesParts(userId: string, scraped: ScrapeResult): Promise<number> {
  assertUserId(userId);
  const artists = scraped.artists.map((e) => e.name).filter(Boolean);
  const groups = scraped.groups.map((e) => e.name).filter(Boolean);
  if (artists.length === 0 && groups.length === 0) return 0;
  const mine: WorkCandidate = {
    hashtag: -1, titleName: scraped.title_name, fullTitle: scraped.full_title ?? "", artists, groups,
  };
  const [others, saved] = await Promise.all([
    readWorkCandidates(userId, { artists, groups, not: { source: scraped.source, id: scraped.source_id } }),
    prisma.title.findFirst({ where: { userId, source: scraped.source, sourceId: scraped.source_id }, select: { hashtag: true } }),
  ]);
  const hits = others.filter((t) => seriesRelation(mine, t) === "series").map((t) => t.hashtag);
  if (hits.length === 0) return 0;
  const index = await getSeriesIndex(userId);
  const parts = new Set<number>();
  for (const h of hits) for (const p of index.series[index.of[h]] ?? [h]) parts.add(p);
  // A re-scrape of a title already in the series is not a new part of it.
  if (saved) parts.delete(saved.hashtag);
  return parts.size;
}
