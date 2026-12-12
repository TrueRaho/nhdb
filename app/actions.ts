"use server";

import { updateTag } from "next/cache";
import { requireUserId } from "../lib/session";
import { titlesListTag, datasetTag, statsTag, titleTag, similarTag, similarAnyTag, seriesTag } from "../lib/cache-tags";
import {
  deleteTitle, deleteTitles, markRead, updateAlterName, upsertScrapedTitle,
  queryTitles, getStats, getSimilar, getTitle, getTitlesByHashtags, getTitlesByRefs, getTagAffinity,
  getGhostTagsFor, getUnnamedHashtags, getSeriesParts,
  type QueryParams, type TagAffinityParams,
} from "../lib/titles";
import { isHashtag } from "../lib/utils";
import { parseRefKey, parseTitleRef, refKey, type TitleKey } from "../lib/sources";
import { CARD_BATCH } from "../lib/swipe";
import { dbTitleToItem, galleryItems } from "../lib/mappers";
import type { Item } from "../lib/data";
import type { ScrapeResult } from "../lib/scrape-payload";
import { UsageLimitError } from "../lib/usage-limits";
import { MAX_COMMIT_BATCH } from "../lib/commit-batch";
import { markDistinct, mergeDuplicates } from "../lib/duplicates";
import { confirmSeries, joinSeries, leaveSeries, moveSeriesPart, rejectSeries, resetSeriesOrder } from "../lib/series";

// Every write that adds, changes or removes titles invalidates the same reads,
// so they all end here and a new write path cannot forget one. updateTag gives
// read-your-writes semantics (it is only allowed in Server Actions); each call
// also makes Next re-render the calling page, which is why a batch save
// invalidates once at the end rather than once per title.
function invalidateTitles(userId: string, hashtags: readonly number[]) {
  updateTag(titlesListTag(userId));
  for (const hashtag of hashtags) {
    updateTag(titleTag(userId, hashtag));
    updateTag(similarTag(userId, hashtag));
  }
  // Broad tag: cached similar-<other> lists of NEIGHBOR titles (tag overlap)
  // reference these titles too and would otherwise go stale forever.
  updateTag(similarAnyTag(userId));
  updateTag(datasetTag(userId));
  updateTag(statsTag(userId));
}

// Persist a scraped payload and invalidate caches with read-your-writes
// semantics (updateTag is only allowed in Server Actions, not Route Handlers).
//
// `alterName` lets the quick-add screen name a title in the same round trip
// that creates it. It is applied as a separate write on purpose: the scrape
// path must never touch alterName on its own (a re-scrape would wipe the user's
// name), so upsertScrapedTitle stays unaware of it. Omitted or blank leaves any
// existing name untouched.
//
// The payload comes back from the browser, so it is untrusted here:
// upsertScrapedTitle re-validates it, and the key the title is filed under is
// the one the database returns (a title from another site has none until its
// first save) — never anything the payload claims.
export async function commitScrapedAction(scraped: ScrapeResult, alterName?: string): Promise<Item | { error: string }> {
  const userId = await requireUserId();
  let saved;
  try {
    saved = await upsertScrapedTitle(userId, scraped);
  } catch (error) {
    // Expected quota failures travel as data: production Next.js redacts
    // thrown server errors, which would hide the actionable message.
    if (error instanceof UsageLimitError) return { error: error.message };
    throw error;
  }
  const { hashtag } = saved;
  const name = alterName?.trim();
  if (name) await updateAlterName(userId, hashtag, name);
  invalidateTitles(userId, [hashtag]);
  // `saved` predates the alterName write, so patch the mapped item rather than
  // re-reading the row with all its relations.
  const item = dbTitleToItem(saved);
  return name ? { ...item, alterName: name } : item;
}

export type CommitOutcome = { item: Item } | { error: string };

// What a failed save in a batch says. Quota and payload errors are about the
// user's own input and safe to show; anything else is logged here and reported
// generically (production would redact a thrown one anyway).
function commitError(error: unknown): string {
  if (error instanceof UsageLimitError) return error.message;
  if (error instanceof Error && error.name === "ValidationError") return error.message;
  console.error("commit failed:", error);
  return "save failed";
}

// The add list's save: several scraped payloads in one round trip (batches cut
// by lib/commit-batch.ts). Titles are written strictly one after another — the
// serialized-write contract — and one failing title does not stop the rest.
// Invalidation runs once for the whole batch, so the page re-renders once.
// Outcomes come back in payload order.
export async function commitScrapedBatchAction(payloads: ScrapeResult[]): Promise<CommitOutcome[]> {
  const userId = await requireUserId();
  if (!Array.isArray(payloads) || payloads.length > MAX_COMMIT_BATCH) {
    throw new Error(`Save at most ${MAX_COMMIT_BATCH} titles at a time`);
  }
  const outcomes: CommitOutcome[] = [];
  const saved: number[] = [];
  for (const payload of payloads) {
    try {
      const row = await upsertScrapedTitle(userId, payload);
      saved.push(row.hashtag);
      outcomes.push({ item: dbTitleToItem(row) });
    } catch (error) {
      outcomes.push({ error: commitError(error) });
    }
  }
  if (saved.length > 0) invalidateTitles(userId, saved);
  return outcomes;
}

export async function deleteTitleAction(hashtag: number) {
  const userId = await requireUserId();
  await deleteTitle(userId, hashtag);
  invalidateTitles(userId, [hashtag]);
}

export async function markReadAction(hashtag: number) {
  const userId = await requireUserId();
  const readCount = await markRead(userId, hashtag);
  updateTag(titlesListTag(userId));
  updateTag(titleTag(userId, hashtag));
  updateTag(statsTag(userId));
  return readCount;
}

export async function updateAlterNameAction(hashtag: number, alterName: string) {
  const userId = await requireUserId();
  await updateAlterName(userId, hashtag, alterName);
  updateTag(titlesListTag(userId));
  updateTag(titleTag(userId, hashtag));
  updateTag(similarAnyTag(userId)); // neighbors' similar lists show this title's name
  updateTag(statsTag(userId)); // alterName feeds stats.recentSessions.name / mostRead.alterName
}

export async function queryTitlesAction(
  params: QueryParams,
): Promise<{ items: Item[]; total: number; baseTotal?: number; titles?: number }> {
  const userId = await requireUserId();
  const res = await queryTitles(userId, params);
  return { items: galleryItems(res.items, res.series), total: res.total, baseTotal: res.baseTotal, titles: res.titles };
}

// timeZone comes from the browser (Intl.resolvedOptions) — the hour-of-day and
// day-of-week charts are rendered as local wall-clock, so they must be bucketed
// in the viewer's zone rather than the database's.
export async function getStatsAction(timeZone?: string) {
  const userId = await requireUserId();
  return getStats(userId, timeZone);
}

export async function getSimilarAction(hashtag: number, limit = 8) {
  const userId = await requireUserId();
  return getSimilar(userId, hashtag, limit);
}

// Fetched on demand rather than shipped inside getDataset(): the full
// tag-to-tag matrix grows with the square of the tag count, and the dataset payload is handed to every
// client on first render — including phones, which is exactly what the split
// layout exists to keep light.
export async function getTagAffinityAction(params: TagAffinityParams) {
  const userId = await requireUserId();
  return getTagAffinity(userId, params);
}

// One title's inferred tags, for the detail view. Reads the same cached index
// the query path filters through: on a cache hit an open modal costs no database
// work; the first open after a write rebuilds the index for the whole collection.
export async function getGhostTagsAction(hashtag: number) {
  const userId = await requireUserId();
  return getGhostTagsFor(userId, hashtag);
}

export async function getTitleAction(hashtag: number): Promise<Item | null> {
  const userId = await requireUserId();
  const t = await getTitle(userId, hashtag);
  return t ? dbTitleToItem(t) : null;
}

// One paste's worth; parseInputs output beyond this is not a human's paste.
const MAX_LOOKUP = 200;

// Which of these titles (`source:id` keys, or anything parseTitleRef reads)
// are already in the collection? Uncached read — the add flow uses it to skip
// re-scraping known titles. Anything that does not parse is simply not looked up.
//
// A key is read as a key first: parseTitleRef hunts for an address anywhere in
// its input, and an id may hold one ("manga.example.com:vol.2-special/x" would
// be a page on the host "vol.2-special"). A link never parses as a key — its
// "https" is no site's name.
export async function findExistingTitlesAction(refs: string[]): Promise<Item[]> {
  const userId = await requireUserId();
  const parsed = new Map<string, TitleKey>();
  for (const raw of Array.isArray(refs) ? refs.slice(0, MAX_LOOKUP) : []) {
    const key = typeof raw === "string" ? (parseRefKey(raw) ?? parseTitleRef(raw)) : null;
    if (key) parsed.set(refKey(key), { source: key.source, id: key.id });
  }
  if (parsed.size === 0) return [];
  const titles = await getTitlesByRefs(userId, [...parsed.values()]);
  return titles.map(dbTitleToItem);
}

// --- The swipe deck (app/swipe): name what has no name yet, or let it go ---

// Every title without a custom name. The client shuffles — a new order on
// every open — and loads the cards a few at a time. Read only.
export async function getSwipeDeckAction(): Promise<number[]> {
  const userId = await requireUserId();
  return getUnnamedHashtags(userId);
}

// The next few cards, in the order asked for. Uncached like the add flow's
// lookup: a title deleted a moment ago simply doesn't come back.
export async function getSwipeCardsAction(hashtags: number[]): Promise<Item[]> {
  const userId = await requireUserId();
  const ids = Array.isArray(hashtags) ? hashtags.filter(isHashtag).slice(0, CARD_BATCH) : [];
  if (ids.length === 0) return [];
  const byHashtag = new Map((await getTitlesByHashtags(userId, ids)).map((t) => [t.hashtag, dbTitleToItem(t)]));
  return ids.flatMap((h) => byHashtag.get(h) ?? []);
}

// Empty the deletion list: every title in ONE statement (lib/titles.ts
// deleteTitles), then what deleteTitleAction invalidates, for each title that
// was actually deleted.
export async function deleteTitlesAction(hashtags: number[]): Promise<number[]> {
  const userId = await requireUserId();
  const deleted = await deleteTitles(userId, hashtags);
  if (deleted.length > 0) invalidateTitles(userId, deleted);
  return deleted;
}

// --- One work saved twice (app/duplicates) ---

// Keep one title of a group /duplicates lists and fold the others into it:
// their reads, custom name and added date move over, then they are deleted
// (lib/duplicates.ts). Failures travel as data — a thrown error is redacted in
// production — and only our own messages are shown.
export async function mergeDuplicatesAction(keep: number, drop: number[]): Promise<{ deleted: number[] } | { error: string }> {
  const userId = await requireUserId();
  try {
    const deleted = await mergeDuplicates(userId, keep, drop);
    invalidateTitles(userId, [keep, ...deleted]);
    return { deleted };
  } catch (error) {
    if (error instanceof Error && error.name === "ValidationError") return { error: error.message };
    console.error("merging duplicates failed:", error);
    return { error: "Could not merge these titles. Try again." };
  }
}

// "Not the same work": the group is never listed again. Touches no title, so
// no cached read changes.
export async function markDistinctAction(hashtags: number[]): Promise<{ ok: true } | { error: string }> {
  const userId = await requireUserId();
  try {
    await markDistinct(userId, hashtags);
    return { ok: true };
  } catch (error) {
    if (error instanceof Error && error.name === "ValidationError") return { error: error.message };
    console.error("ruling duplicates out failed:", error);
    return { error: "Could not save that. Try again." };
  }
}

// A title's series for the details' strip, in reading order (no parts when it
// is not part of one), and whether the user set that order.
export async function getSeriesAction(hashtag: number): Promise<{ parts: Item[]; customOrder: boolean }> {
  const userId = await requireUserId();
  const { parts, customOrder } = await getSeriesParts(userId, hashtag);
  return { parts: parts.map(dbTitleToItem), customOrder };
}

// The user's answers about series (and the order of their parts) change no
// title, only which titles fold into one card and which part a card shows:
// the series index and the gallery's pages.
function invalidateSeries(userId: string) {
  updateTag(seriesTag(userId));
  updateTag(titlesListTag(userId));
}

async function answerSeries(
  userId: string, what: string, answer: () => Promise<unknown>,
): Promise<{ ok: true } | { error: string }> {
  try {
    await answer();
    invalidateSeries(userId);
    return { ok: true };
  } catch (error) {
    if (error instanceof Error && error.name === "ValidationError") return { error: error.message };
    console.error(`${what} failed:`, error);
    return { error: "Could not save that. Try again." };
  }
}

// "One series" / "not a series" on a suggestion of /duplicates.
export async function confirmSeriesAction(hashtags: number[]): Promise<{ ok: true } | { error: string }> {
  const userId = await requireUserId();
  return answerSeries(userId, "confirming a series", () => confirmSeries(userId, hashtags));
}

export async function rejectSeriesAction(hashtags: number[]): Promise<{ ok: true } | { error: string }> {
  const userId = await requireUserId();
  return answerSeries(userId, "rejecting a series", () => rejectSeries(userId, hashtags));
}

// "Not part of this series" in a title's details.
export async function leaveSeriesAction(hashtag: number): Promise<{ ok: true } | { error: string }> {
  const userId = await requireUserId();
  return answerSeries(userId, "leaving a series", () => leaveSeries(userId, hashtag));
}

// "Add to a series" in a title's details: `moving` joins `target`'s series, or
// the two start one.
export async function joinSeriesAction(moving: number, target: number): Promise<{ ok: true } | { error: string }> {
  const userId = await requireUserId();
  return answerSeries(userId, "joining a series", () => joinSeries(userId, moving, target));
}

// "Earlier" / "later" on a part in the details' strip, and "automatic order".
export async function moveSeriesPartAction(hashtag: number, step: -1 | 1): Promise<{ ok: true } | { error: string }> {
  const userId = await requireUserId();
  return answerSeries(userId, "moving a part", () => moveSeriesPart(userId, hashtag, step));
}

export async function resetSeriesOrderAction(hashtag: number): Promise<{ ok: true } | { error: string }> {
  const userId = await requireUserId();
  return answerSeries(userId, "resetting a series' order", () => resetSeriesOrder(userId, hashtag));
}
