// The search box: forgiving, word by word.
//
// A query is split into words, and a title matches when every word is found
// somewhere in it — title, custom name, artists, groups, parodies, characters,
// tags or site, in any order and across fields ("naruto hinata" finds a title
// whose parody is one and whose character is the other).
//
// What a word forgives:
//   * case, accents and full-width forms ("Pokémon", "ＰＯＫＥＭＯＮ" → pokemon);
//   * punctuation and spacing ("re:zero" = "re zero", "bigbreasts" finds
//     "big breasts", because the title's words are also compared glued together);
//   * the end of a word still being typed (it is a substring match);
//   * typos, the way Meilisearch counts them: one in a word of 5+ letters, two
//     in 9+, a swap of neighbours counting as one ("naurto" → "naruto"). Typo
//     matches are used only for a word that has NO exact match
//     anywhere in the collection, so a correctly spelled word never drags in
//     look-alikes ("glasses" does not also find "classes").
//
// Why not a search engine: a collection is capped at 5000 titles. Its whole
// vocabulary fits in memory and a query scans it in milliseconds, while
// Meilisearch/Typesense would be one more service to host and keep in sync, and
// Postgres pg_trgm needs an extension, a migration and per-field indexes, and
// still would not split a query into words across fields.
//
// Client-safe and dependency-free; lib/titles.ts builds the index from the
// database and caches it.

/** Lowercase, accents off (Latin/Cyrillic/Greek only), compatibility forms folded, punctuation → spaces. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKD")
    // Only marks on alphabetic scripts: Japanese voicing marks are marks too,
    // and が is not か.
    .replace(/([\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}])\p{M}+/gu, "$1")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

/** At most this many words of a query count; the rest is ignored. */
export const MAX_QUERY_WORDS = 8;

/** The query's words, normalized and deduplicated. */
export function queryWords(query: string): string[] {
  const words = normalizeText(query).split(" ").filter(Boolean);
  return [...new Set(words)].slice(0, MAX_QUERY_WORDS);
}

const ALPHABETIC = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]+$/u;

/** How many typos a query word may carry: Meilisearch's defaults (5 → 1, 9 → 2). */
export function typoBudget(word: string): number {
  // Numbers and unspaced scripts (Japanese, Chinese) must match exactly: "c95"
  // is not "c96", and a one-character change in kanji is another word.
  if (!ALPHABETIC.test(word)) return 0;
  const length = [...word].length;
  return length >= 9 ? 2 : length >= 5 ? 1 : 0;
}

/**
 * Optimal-string-alignment distance (Levenshtein plus adjacent swaps), giving up
 * early: anything over `max` is reported as `max + 1`.
 */
export function editDistance(a: string, b: string, max: number): number {
  const s = [...a];
  const t = [...b];
  if (Math.abs(s.length - t.length) > max) return max + 1;
  let before = new Array<number>(t.length + 1).fill(0); // row i-2
  let previous = Array.from({ length: t.length + 1 }, (_, j) => j); // row i-1
  for (let i = 1; i <= s.length; i++) {
    const current = new Array<number>(t.length + 1);
    current[0] = i;
    let best = current[0];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let d = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) d = Math.min(d, before[j - 2] + 1);
      current[j] = d;
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    before = previous;
    previous = current;
  }
  return Math.min(previous[t.length], max + 1);
}

/** Whether `word` (from a title) is `query` (a query word) misspelled, within its budget. */
function typoMatch(query: string, word: string, budget: number): boolean {
  if (editDistance(query, word, budget) <= budget) return true;
  // A longer word may be one still being typed with a typo in it ("naurt" → "naruto").
  const head = [...word].slice(0, [...query].length).join("");
  return head !== word && editDistance(query, head, budget) <= budget;
}

/**
 * The collection, ready to search: one normalized text per title, plus each
 * distinct word and the titles it occurs in. Plain arrays, so it can be cached.
 */
export type SearchIndex = {
  hashtags: number[];
  texts: string[];
  words: string[];
  /** Per word, the positions in `hashtags` of the titles containing it. */
  postings: number[][];
};

export function buildSearchIndex(rows: { hashtag: number; text: string }[]): SearchIndex {
  const hashtags: number[] = [];
  const texts: string[] = [];
  const position = new Map<string, number>();
  const words: string[] = [];
  const postings: number[][] = [];
  for (const row of rows) {
    const doc = hashtags.length;
    const text = normalizeText(row.text);
    hashtags.push(row.hashtag);
    texts.push(text);
    for (const word of new Set(text.split(" "))) {
      if (!word) continue;
      let at = position.get(word);
      if (at === undefined) {
        at = words.length;
        position.set(word, at);
        words.push(word);
        postings.push([]);
      }
      postings[at].push(doc);
    }
  }
  return { hashtags, texts, words, postings };
}

/**
 * The titles matching `query`, or null when it has no words to search for (it
 * was only punctuation). `extra` maps more names to titles — the ghost tags,
 * which a title does not carry but probably should — matched the same way.
 */
export function searchTitles(index: SearchIndex, query: string, extra?: Record<string, number[]>): number[] | null {
  const words = queryWords(query);
  if (words.length === 0) return null;
  // Glued forms, for a query word that runs words together ("bigbreasts").
  let glued: string[] | null = null;
  const extras = extra
    ? Object.entries(extra).map(([name, hashtags]) => ({ text: normalizeText(name), hashtags }))
    : [];

  let result = null as Set<number> | null;
  for (const word of words) {
    const hits = new Set<number>();
    // Exact: a substring of the title's text, or of its glued text for a word
    // long enough that gluing cannot make up a match from fragments.
    const long = [...word].length >= 4;
    if (long) glued ??= index.texts.map((t) => t.replaceAll(" ", ""));
    index.texts.forEach((text, doc) => {
      if (text.includes(word) || (long && glued![doc].includes(word))) hits.add(index.hashtags[doc]);
    });
    for (const e of extras) {
      if (e.text.includes(word)) for (const h of e.hashtags) hits.add(h);
    }
    // Typos only when the word, as typed, is nowhere at all.
    const budget = hits.size === 0 ? typoBudget(word) : 0;
    if (budget > 0) {
      index.words.forEach((w, i) => {
        if (typoMatch(word, w, budget)) for (const doc of index.postings[i]) hits.add(index.hashtags[doc]);
      });
      for (const e of extras) {
        if (e.text.split(" ").some((w) => typoMatch(word, w, budget))) for (const h of e.hashtags) hits.add(h);
      }
    }
    result = result === null ? hits : new Set([...result].filter((h) => hits.has(h)));
    if (result.size === 0) break;
  }
  return [...(result ?? [])];
}
