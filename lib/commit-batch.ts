// How the add list's "save" is cut into server round trips. Client-safe: no
// imports, so ScrapeJobsProvider and the Server Action share these numbers.
//
// One Server Action per batch instead of one per title, because every action
// that calls updateTag makes Next re-render the page it was called from (the
// gallery: a full first-page query plus the dataset) and ship that render back,
// and the client runs actions one at a time — a 40-title save used to be 40
// such renders, with every other action queued behind them. The titles inside
// a batch are still written one after another (lib/titles.ts upsertScrapedTitle
// under the per-user lock), so the serialized-write contract is unchanged.

/** Titles per Server Action call. The server refuses more. */
export const MAX_COMMIT_BATCH = 25;

/**
 * Serialized payload bytes per call, kept well under Next's 1 MB Server Action
 * body limit. A single payload is capped by lib/scrape-payload.ts far below it,
 * so a batch always holds at least one title.
 */
export const MAX_COMMIT_BATCH_BYTES = 512 * 1024;

/** Cut `items` into consecutive batches by count and by `sizeOf` bytes, order kept. */
export function commitBatches<T>(
  items: readonly T[],
  sizeOf: (item: T) => number,
  maxCount = MAX_COMMIT_BATCH,
  maxBytes = MAX_COMMIT_BATCH_BYTES,
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = sizeOf(item);
    if (current.length > 0 && (current.length >= maxCount || bytes + size > maxBytes)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
