// One gallery card per series: pure, so lib/titles.ts queryTitles can fold
// the ordered keys of a query before reading one page of rows, as it orders
// "random" and "tag-count" in app code.

export interface SeriesLookup {
  /** Each series' parts in reading order. */
  series: readonly (readonly number[])[];
  /** A part's series, as its index in `series`. */
  of: Readonly<Record<number, number>>;
}

export interface Card {
  /** The title the card shows and opens. */
  hashtag: number;
  /** For a series: its index, and how many of its parts the query matched. */
  series?: number;
  matching?: number;
}

/**
 * The query's titles as cards, in the query's order: a series takes the place
 * of its best-placed matching part, and shows the first part in reading order
 * that matches and is unread — where the reader is in the series — or, once
 * all are read, the first that matches.
 */
export function foldSeries(ordered: readonly number[], index: SeriesLookup, unread: ReadonlySet<number>): Card[] {
  const cards: Card[] = [];
  const found = new Map<number, { card: Card; parts: Set<number> }>();
  for (const h of ordered) {
    const s = index.of[h];
    if (s === undefined) {
      cards.push({ hashtag: h });
      continue;
    }
    const seen = found.get(s);
    if (seen) {
      seen.parts.add(h);
      continue;
    }
    const card: Card = { hashtag: h, series: s };
    found.set(s, { card, parts: new Set([h]) });
    cards.push(card);
  }
  for (const [s, { card, parts }] of found) {
    const inOrder = index.series[s].filter((h) => parts.has(h));
    card.hashtag = inOrder.find((h) => unread.has(h)) ?? inOrder[0];
    card.matching = parts.size;
  }
  return cards;
}
