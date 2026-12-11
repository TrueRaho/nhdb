// One work saved more than once — the Japanese original and, months later,
// its English translation, say. Found by name (lib/title-relation.ts), shown
// on /duplicates, and asked about when a title is added (/api/scrape).
//
// Deliberately uncached, like the add flow's lookups: the page is opened now
// and then, and what it shows must already reflect a merge or a "not the same
// work" made a moment ago. Reading the collection's names is one query.

import "server-only";
import { Prisma } from "./generated/prisma/client";
import { prisma } from "./db";
import { getTitlesByHashtags } from "./titles";
import { userWriteLockSql } from "./usage-budget";
import { mergeTitlesSql } from "./title-merge";
import { allPairs, pairVerdictSql } from "./title-pairs";
import { findSameWorkGroups, sameWork, type WorkCandidate } from "./title-relation";
import { readWorkCandidates } from "./work-candidates";
import { getSeriesIndex } from "./series";
import { dbTitleToItem, galleryItems } from "./mappers";
import { isHashtag } from "./utils";
import type { Item } from "./data";
import type { ScrapeResult } from "./scrape-payload";

/** The most titles one action merges or rules on; a real group is 2–3. */
export const MAX_GROUP = 20;

export class DuplicateError extends Error {
  name = "ValidationError";
}

function assertUserId(userId: string): void {
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new Error("A user ID is required to access the collection");
  }
}

/** The groups as hashtags, with the pairs the user ruled out left apart. */
export async function getDuplicateHashtagGroups(userId: string): Promise<number[][]> {
  assertUserId(userId);
  const [titles, ruled] = await Promise.all([
    readWorkCandidates(userId),
    prisma.titlePair.findMany({ where: { userId, verdict: "distinct" }, select: { a: true, b: true } }),
  ]);
  return findSameWorkGroups(titles, ruled.map((p) => [p.a, p.b] as const));
}

/** The groups as the titles the page shows, in hashtag order. */
export async function getDuplicateGroups(userId: string): Promise<Item[][]> {
  const groups = await getDuplicateHashtagGroups(userId);
  if (groups.length === 0) return [];
  const rows = await getTitlesByHashtags(userId, groups.flat());
  const items = new Map(rows.map((t) => [t.hashtag, dbTitleToItem(t)]));
  return groups.map((g) => g.flatMap((h) => items.get(h) ?? [])).filter((g) => g.length > 1);
}

/**
 * The series /duplicates asks about (lib/series.ts), as the titles the page
 * shows in reading order. A title already in a series carries its badge, so
 * the page can say that answering joins two series.
 */
export async function getSeriesSuggestionGroups(userId: string): Promise<Item[][]> {
  assertUserId(userId);
  const index = await getSeriesIndex(userId);
  if (index.suggestions.length === 0) return [];
  const members = index.suggestions.flatMap((s) => s.members);
  const badges = Object.fromEntries(members.flatMap((h) => {
    const s = index.of[h];
    return s === undefined ? [] : [[h, { size: index.series[s].length }]];
  }));
  const items = new Map(galleryItems(await getTitlesByHashtags(userId, members), badges).map((i) => [i.hashtag, i]));
  return index.suggestions
    .map((s) => s.members.flatMap((h) => items.get(h) ?? []))
    .filter((g) => g.length > 1);
}

/**
 * Titles already in the collection that are the work being added — asked
 * after a scrape, before the save. Only titles sharing one of its artists or
 * groups are read; a title crediting nobody is not compared (it would mean
 * reading the whole collection on every add, for the rare title without
 * credits; /duplicates still finds those).
 */
export async function findSameWorks(userId: string, scraped: ScrapeResult): Promise<Item[]> {
  assertUserId(userId);
  const artists = scraped.artists.map((e) => e.name).filter(Boolean);
  const groups = scraped.groups.map((e) => e.name).filter(Boolean);
  if (artists.length === 0 && groups.length === 0) return [];
  const mine: WorkCandidate = {
    hashtag: -1, titleName: scraped.title_name, fullTitle: scraped.full_title ?? "", artists, groups,
  };
  const found = (await readWorkCandidates(userId, { artists, groups, not: { source: scraped.source, id: scraped.source_id } }))
    .filter((t) => sameWork(mine, t))
    .map((t) => t.hashtag)
    .slice(0, MAX_GROUP);
  if (found.length === 0) return [];
  return (await getTitlesByHashtags(userId, found)).map(dbTitleToItem).sort((a, b) => a.hashtag - b.hashtag);
}

/** Validated hashtags of one group as the page currently shows it, or an error the page can show. */
async function checkedGroup(userId: string, hashtags: unknown): Promise<number[]> {
  const ids = Array.isArray(hashtags) ? [...new Set(hashtags.filter(isHashtag))] : [];
  if (ids.length < 2 || ids.length > MAX_GROUP) throw new DuplicateError("Pick the titles of one group.");
  const groups = await getDuplicateHashtagGroups(userId);
  if (!groups.some((g) => ids.every((h) => g.includes(h)))) {
    throw new DuplicateError("These titles are no longer listed as one work. Reload the page.");
  }
  return ids;
}

/**
 * Keep `keep`, fold the rest of its group into it and delete them
 * (lib/title-merge.ts). Only titles the page lists as one work can be merged:
 * this is a delete, and the check keeps a stale page or a bad request from
 * folding two different works together. Returns the deleted hashtags.
 */
export async function mergeDuplicates(userId: string, keep: number, drop: unknown): Promise<number[]> {
  assertUserId(userId);
  if (!isHashtag(keep)) throw new DuplicateError("Pick the title to keep.");
  const others = Array.isArray(drop) ? drop.filter((h) => h !== keep) : [];
  const ids = await checkedGroup(userId, [keep, ...others]);
  const rest = ids.filter((h) => h !== keep);
  const [fold, moveReads, remove] = mergeTitlesSql(userId, keep, rest);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(userWriteLockSql(userId));
    const kept = await tx.$queryRaw<{ hashtag: number }[]>(fold);
    if (kept.length === 0) throw new DuplicateError("That title is no longer in your collection.");
    await tx.$executeRaw(moveReads);
    const deleted = await tx.$queryRaw<{ hashtag: number }[]>(remove);
    return deleted.map((r) => r.hashtag);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

/** "Not the same work": every pair of the group is remembered and never listed again. */
export async function markDistinct(userId: string, hashtags: unknown): Promise<void> {
  assertUserId(userId);
  const ids = await checkedGroup(userId, hashtags);
  await prisma.$executeRaw(pairVerdictSql(userId, allPairs(ids), "distinct"));
}
