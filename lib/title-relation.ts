// Are two titles one work saved twice? Client-safe and pure: /duplicates
// (lib/duplicates.ts) groups the collection with it, and /api/scrape asks it
// about a title being added.
//
// Judged from the names only, among titles that share an artist or a group
// (the caller blocks on those). Measured on 208 public galleries of four
// artists, with the Japanese title as the truth: precision 0.93, recall 0.90.
// Tags and page counts were tried and lost: an artist's series shares its
// tags, and two scans of one work differ by a few pages (26 vs 32).
//
// The rule, and why each part is there:
//   * Two names match when one pair of their halves ("romaji | English" are
//     alternatives of one name) shares at least 80% of its words. 0.67–0.8
//     gave the same result on the sample; above 0.8 lost translations.
//   * Parts of one story are different works, so a pair is refused when
//       - the numbers in the names differ (all halves: "… 1" / "… 2");
//       - a part word is in one name only (zenpen/kouhen, jou/chuu/ge, after);
//       - each name has a word the other lacks — a long title with one word
//         swapped is a volume name (a series named after months);
//       - the full printed titles carry different parts in round brackets —
//         "(1)", "(Zenpen)", "(Zero)" — which the display name drops; or
//         different events: one release is not sold at C86 and C88.
// Without the full title (rows saved before migration 9e until
// `pnpm rescrape --full-title`), the chapters "(1)"…"(6)" of one series read
// as one work: on the owner's collection 8 groups, 2 of them real; with it,
// the 2 real ones and 3 that the page marks for a look.

export const SAME_WORK_SHARE = 0.8;
/** Titles that name no artist and no group are compared with each other only, at this share. */
export const SAME_WORK_SHARE_NO_PEOPLE = 0.9;

const BRACKET = String.raw`(?:\([^()]*\)|\[[^\[\]]*\]|\{[^{}]*\}|【[^【】]*】)`;
const LEADING = new RegExp(String.raw`^${BRACKET}\s*`, "u");
const TRAILING = new RegExp(String.raw`\s*${BRACKET}$`, "u");

/** The name without bracket groups at either end: events, circles, languages, scanlators. */
export function nameCore(name: string): string {
  let s = name.trim();
  for (;;) {
    const next = s.replace(LEADING, "").replace(TRAILING, "");
    if (next === s) return s.trim();
    s = next;
  }
}

/** Compatibility-folded, lowercase, punctuation turned into spaces. */
export function foldWords(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

/** Words of a folded string; an empty string has none. */
const wordsOf = (folded: string): string[] => folded.split(" ").filter(Boolean);

/** The halves of a name — "romaji | English" are two spellings of one name — as folded words. */
function halves(name: string): string[] {
  const core = nameCore(name);
  const out = core.split(/\s+[|/]\s+/).map(foldWords).filter(Boolean);
  return out.length > 0 ? out : [foldWords(core)];
}

const ROMAN: Record<string, number> = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9 };

/** Words that name a part of one story: two titles differing by one are two works. */
export const PART_WORDS: ReadonlySet<string> = new Set([
  "zenpen", "chuuhen", "kouhen", "kanketsuhen", "kanketsu", "jouhen", "gehen", "jou", "chuu", "ge",
  "after", "before", "motto", "zoku", "sequel", "prequel", "omake", "extra", "special", "tokubetsu",
  "christmas", "zero", "ni", "san", "yon",
]);

function marks(folded: string): number[] {
  const out: number[] = [];
  for (const m of folded.matchAll(/[0-9]+/g)) out.push(Number(m[0]));
  for (const w of folded.split(" ")) if (w in ROMAN) out.push(ROMAN[w]);
  return out;
}

const sameSet = <T>(x: ReadonlySet<T>, y: ReadonlySet<T>) => x.size === y.size && [...x].every((v) => y.has(v));

function overlap(x: ReadonlySet<string>, y: ReadonlySet<string>): number {
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared;
}

function jaccard(x: ReadonlySet<string>, y: ReadonlySet<string>): number {
  const shared = overlap(x, y);
  const union = x.size + y.size - shared;
  return union === 0 ? 0 : shared / union;
}

const PART_LABEL = new Set(["vol", "ch", "chapter", "part"]);

/** "(1)", "(Zenpen)", "(Vol. 2)": round groups of the full title made only of part marks. */
function bracketParts(full: string): string[] {
  const out: string[] = [];
  for (const m of full.matchAll(/\(([^()]*)\)/g)) {
    const words = wordsOf(foldWords(m[1]));
    const isPart = (w: string) => /^[0-9]+$/.test(w) || w in ROMAN || PART_WORDS.has(w) || PART_LABEL.has(w);
    if (words.length > 0 && words.every(isPart)) out.push(words.join(" "));
  }
  return out.sort();
}

/** The event a release was sold at: the leading round group, "(C92)". */
function eventOf(full: string): string {
  const m = /^\s*\(([^()]*)\)/.exec(full);
  return m ? foldWords(m[1]) : "";
}

// ---- Series: parts of one story, saved as separate titles -----------------
//
// Measured on the owner's collection (734 titles, full titles known): titles
// sharing an artist or a group whose printed titles are the same once the
// part words are set aside — numbers, roman numerals, zenpen/kouhen, month
// names, "after" — are parts of one series: 43 series of 112 titles, all of
// them real. Looser likenesses (one name holds the other; a word or two
// swapped) found 18 more and about three mistakes, so those are only offered.

const MONTHS = [
  "mutsuki", "kisaragi", "yayoi", "uzuki", "satsuki", "minazuki",
  "fumizuki", "hazuki", "nagatsuki", "kannazuki", "shimotsuki", "shiwasu",
];

/** Where a part word puts a title in its series. */
const ORDER_WORDS: Record<string, number> = {
  before: -1, prequel: -1, zero: 0,
  zenpen: 1, jou: 1, jouhen: 1, chuuhen: 2, chuu: 2, kouhen: 3, ge: 3, gehen: 3, kanketsuhen: 4, kanketsu: 4,
  ni: 2, san: 3, yon: 4,
  after: 1000, omake: 1000, extra: 1000, special: 1000, tokubetsu: 1000, christmas: 1000,
  zoku: 1000, motto: 1000, sequel: 1000,
};

const VOLUME_WORDS: ReadonlySet<string> = new Set([
  ...MONTHS, ...Object.keys(ORDER_WORDS), ...PART_WORDS, ...Object.keys(ROMAN), ...PART_LABEL, "hen",
]);

const isVolume = (w: string) => /^[0-9]+$/.test(w) || VOLUME_WORDS.has(w);

/** A part word's place, or nothing for a label ("vol") or an ordinary word. */
function volumeValue(w: string): number | null {
  if (/^[0-9]+$/.test(w)) return Number(w);
  if (w in ROMAN) return ROMAN[w];
  if (w in ORDER_WORDS) return ORDER_WORDS[w];
  const month = MONTHS.indexOf(w);
  return month >= 0 ? month + 1 : null;
}

/**
 * What a series is judged on: the printed title when there is one (part
 * numbers live in its trailing brackets), without [circle/language/scanlator],
 * {group} and the leading (event).
 */
function seriesText(w: WorkName): string {
  return (w.fullTitle || w.titleName)
    .replace(/\[[^[\]]*\]|\{[^{}]*\}|【[^【】]*】/gu, " ")
    .replace(/^\s*\([^()]*\)/u, " ")
    .replace(/[()]/g, " ");
}

/** One title's name taken apart once, for the many pairs it is compared in. */
export interface PreparedName {
  /** Halves of the display name as word sets. */
  halves: Set<string>[];
  /** Numbers in any half. */
  marks: Set<number>;
  /** The printed title, "" when unknown. */
  full: string;
  parts: string;
  event: string;
  /** Halves of the series text: all words, and the stem without part words. */
  seriesHalves: { all: Set<string>; stem: Set<string> }[];
  /** Part words of the half that has most, in the order they are written. */
  volume: string[];
}

export function prepareName(w: WorkName): PreparedName {
  const hs = halves(w.titleName);
  const full = w.fullTitle ?? "";
  const textHalves = nameCore(seriesText(w)).split(/\s+[|/]\s+/).map(foldWords).filter(Boolean);
  const partsText = bracketParts(full || w.titleName).join(" ");
  let volume: string[] = [];
  for (const h of hs) {
    const words = wordsOf(`${h} ${partsText}`).filter((x) => volumeValue(x) !== null);
    if (words.length > volume.length) volume = words;
  }
  return {
    halves: hs.map((h) => new Set(wordsOf(h))),
    marks: new Set(hs.flatMap(marks)),
    full,
    parts: full ? bracketParts(full).join("|") : "",
    event: full ? eventOf(full) : "",
    seriesHalves: (textHalves.length ? textHalves : [""]).map((h) => {
      const all = new Set(wordsOf(h));
      return { all, stem: new Set([...all].filter((x) => !isVolume(x))) };
    }),
    volume,
  };
}

function namesMatchPrepared(a: PreparedName, b: PreparedName, minShare: number): boolean {
  let best: { share: number; noPart: boolean; x: Set<string>; y: Set<string> } | null = null;
  for (const x of a.halves) {
    for (const y of b.halves) {
      const share = jaccard(x, y);
      let noPart = true;
      for (const w of x) if (!y.has(w) && PART_WORDS.has(w)) noPart = false;
      for (const w of y) if (!x.has(w) && PART_WORDS.has(w)) noPart = false;
      if (!best || share > best.share || (share === best.share && noPart && !best.noPart)) {
        best = { share, noPart, x, y };
      }
    }
  }
  if (!best || best.share < minShare || !best.noPart) return false;
  if (!sameSet(a.marks, b.marks)) return false;
  const onlyX = [...best.x].some((w) => !best.y.has(w));
  const onlyY = [...best.y].some((w) => !best.x.has(w));
  return !(onlyX && onlyY);
}

/** The display names: see the rule at the top of the file. */
export function namesMatch(a: string, b: string, minShare = SAME_WORK_SHARE): boolean {
  return namesMatchPrepared(prepareName({ titleName: a }), prepareName({ titleName: b }), minShare);
}

function fullTitlesMatchPrepared(a: PreparedName, b: PreparedName): boolean {
  if (!a.full || !b.full) return true;
  if (a.parts !== b.parts) return false;
  return !a.event || !b.event || a.event === b.event;
}

/** The full printed titles, when both titles have one: the same parts, the same event. */
export function fullTitlesMatch(a: string | undefined, b: string | undefined): boolean {
  return fullTitlesMatchPrepared(prepareName({ titleName: "", fullTitle: a }), prepareName({ titleName: "", fullTitle: b }));
}

export interface WorkName {
  titleName: string;
  /** The whole printed title (migration 9e), "" when unknown. */
  fullTitle?: string;
}

export function sameWork(a: WorkName, b: WorkName, minShare = SAME_WORK_SHARE): boolean {
  return sameWorkPrepared(prepareName(a), prepareName(b), minShare);
}

function sameWorkPrepared(a: PreparedName, b: PreparedName, minShare: number): boolean {
  return namesMatchPrepared(a, b, minShare) && fullTitlesMatchPrepared(a, b);
}

/**
 * How two titles of one artist or group relate: one work ("same"), parts of
 * one series ("series": the printed titles are the same once part words are
 * set aside), possibly one series ("maybe": one name holds the other, or a
 * word or two are swapped in a longer name), or nothing.
 */
export type SeriesRelation = "same" | "series" | "maybe" | null;

function relationPrepared(a: PreparedName, b: PreparedName): SeriesRelation {
  if (sameWorkPrepared(a, b, SAME_WORK_SHARE)) return "same";
  let best: { stem: number; shared: number; x: PreparedName["seriesHalves"][number]; y: PreparedName["seriesHalves"][number] } | null = null;
  for (const x of a.seriesHalves) {
    for (const y of b.seriesHalves) {
      const stem = jaccard(x.stem, y.stem), shared = overlap(x.stem, y.stem);
      if (!best || stem > best.stem || (stem === best.stem && shared > best.shared)) best = { stem, shared, x, y };
    }
  }
  if (!best || best.shared < 2) return null;
  const { x, y, shared } = best;
  if (best.stem === 1 && !sameSet(x.all, y.all)) return "series";
  const onlyX = x.stem.size - shared, onlyY = y.stem.size - shared;
  if ((onlyX === 0 || onlyY === 0) && Math.min(x.stem.size, y.stem.size) >= 2) return "maybe";
  if (onlyX <= 2 && onlyY <= 2 && shared >= 3) return "maybe";
  return null;
}

export function seriesRelation(a: WorkName, b: WorkName): SeriesRelation {
  return relationPrepared(prepareName(a), prepareName(b));
}

export interface WorkCandidate extends WorkName {
  hashtag: number;
  /** Artist and group names; a group is told apart from an artist of the same name. */
  artists: readonly string[];
  groups: readonly string[];
  /** Upload time in ms, null when the site does not say: breaks ties in a series' order. */
  uploadedAt?: number | null;
}

const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** Union-find over hashtags, for grouping pairs into works and series. */
function unionFind() {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    if (!parent.has(x)) parent.set(x, x);
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; }
    return r;
  };
  return {
    find,
    union: (a: number, b: number) => parent.set(find(a), find(b)),
    /** The sets of everything ever joined or looked up, each with ≥ `min` members. */
    groups(min = 2): number[][] {
      const out = new Map<number, number[]>();
      for (const h of parent.keys()) {
        const root = find(h);
        const g = out.get(root);
        if (g) g.push(h);
        else out.set(root, [h]);
      }
      return [...out.values()].filter((g) => g.length >= min);
    },
  };
}

/** Titles by the people they credit; titles crediting nobody are returned apart. */
function blocks<T extends WorkCandidate>(titles: readonly T[]): { byPerson: T[][]; nobody: T[] } {
  const byPerson = new Map<string, T[]>();
  const nobody: T[] = [];
  for (const t of titles) {
    const people = [...t.artists.map((n) => `a:${n}`), ...t.groups.map((n) => `g:${n}`)];
    if (people.length === 0) nobody.push(t);
    for (const p of new Set(people)) {
      const list = byPerson.get(p);
      if (list) list.push(t);
      else byPerson.set(p, [t]);
    }
  }
  return { byPerson: [...byPerson.values()], nobody };
}

/** Every pair of titles in one block, each pair once across blocks. */
function* pairsOf<T extends WorkCandidate>(lists: readonly (readonly T[])[], seen: Set<string>): Generator<[T, T]> {
  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.hashtag === b.hashtag) continue;
        const key = pairKey(a.hashtag, b.hashtag);
        if (seen.has(key)) continue;
        seen.add(key);
        yield [a, b];
      }
    }
  }
}

/**
 * The collection's titles that are one work saved more than once, as groups
 * of hashtags (each sorted, groups ordered by their first). Only titles that
 * share an artist or a group are compared — a work is credited to its people
 * on every upload — and titles crediting nobody only with each other, at a
 * stricter share. `distinct` holds pairs the user said are not one work; a
 * group still forms through a third title the user has not ruled on.
 */
export function findSameWorkGroups(
  titles: readonly WorkCandidate[],
  distinct: Iterable<readonly [number, number]> = [],
): number[][] {
  const ruledOut = new Set<string>();
  for (const [a, b] of distinct) ruledOut.add(pairKey(a, b));
  const prepared = new Map(titles.map((t) => [t.hashtag, prepareName(t)]));
  const { byPerson, nobody } = blocks(titles);
  const uf = unionFind();
  const seen = new Set<string>();
  const compare = (lists: readonly (readonly WorkCandidate[])[], share: number) => {
    for (const [a, b] of pairsOf(lists, seen)) {
      if (ruledOut.has(pairKey(a.hashtag, b.hashtag))) continue;
      if (sameWorkPrepared(prepared.get(a.hashtag)!, prepared.get(b.hashtag)!, share)) uf.union(a.hashtag, b.hashtag);
    }
  };
  compare(byPerson, SAME_WORK_SHARE);
  compare([nobody], SAME_WORK_SHARE_NO_PEOPLE);
  return uf.groups().map((g) => g.sort((x, y) => x - y)).sort((x, y) => x[0] - y[0]);
}

/** What the user said about pairs the names put together or kept apart. */
export interface SeriesDecisions {
  /** "One series": joined even where the names alone would not join them. */
  series?: Iterable<readonly [number, number]>;
  /** "Not a series" / "not part of this series": never joined by the names. */
  notSeries?: Iterable<readonly [number, number]>;
  /** Places the user moved parts to (series_positions): a series' order where it has one. */
  order?: ReadonlyMap<number, number>;
}

export interface SeriesSuggestion {
  /** The titles that might be one series, in reading order. */
  members: number[];
  /** The likenesses that put them together, smaller hashtag first: what an answer is stored on. */
  links: [number, number][];
}

export interface SeriesFound {
  /** Each series' parts in reading order; series ordered by their smallest hashtag. */
  series: number[][];
  /** Possible series the user is asked about (/duplicates). */
  suggestions: SeriesSuggestion[];
}

const compareKeys = (x: readonly number[], y: readonly number[]) => {
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
};

/**
 * Parts in reading order: by the part words each name carries beyond those
 * every part shares ("Kaze no Oka" is 1, "… 2" is 2, Zenpen before Kouhen,
 * months in their order, "After" last), then by upload date, then by hashtag.
 * Where the user moved parts (`order`), those keep the places they were given
 * (placeOrdered).
 */
export function orderParts<T extends WorkCandidate>(
  parts: readonly T[], prepared?: ReadonlyMap<number, PreparedName>, order?: ReadonlyMap<number, number>,
): T[] {
  const volumes = parts.map((t) => (prepared?.get(t.hashtag) ?? prepareName(t)).volume);
  // Part words every part carries ("ni" the particle, a shared "2" in the stem) order nothing.
  const common = new Map<string, number>();
  for (const w of new Set(volumes[0] ?? [])) {
    const n = Math.min(...volumes.map((v) => v.filter((x) => x === w).length));
    if (n > 0) common.set(w, n);
  }
  const keyed = parts.map((t, i) => {
    const drop = new Map(common);
    const key: number[] = [];
    for (const w of volumes[i]) {
      const left = drop.get(w) ?? 0;
      if (left > 0) { drop.set(w, left - 1); continue; }
      key.push(volumeValue(w)!);
    }
    return { t, key: key.length ? key : [1] };
  });
  const uploaded = (t: T) => t.uploadedAt ?? Number.POSITIVE_INFINITY;
  const auto = keyed
    .sort((x, y) => compareKeys(x.key, y.key) || (uploaded(x.t) - uploaded(y.t) || 0) || x.t.hashtag - y.t.hashtag)
    .map((k) => k.t);
  return order ? placeOrdered(auto, order) : auto;
}

/**
 * The automatic order with the user's places applied. Parts the user placed
 * come in the order of their stored positions; a part without one (it joined
 * after the order was set) goes right after the placed part that precedes it
 * in the automatic order — where the names would put it among them — or first
 * when none does.
 */
export function placeOrdered<T extends { hashtag: number }>(auto: readonly T[], order: ReadonlyMap<number, number>): T[] {
  if (!auto.some((t) => order.has(t.hashtag))) return [...auto];
  const rank = new Map(auto.map((t, i) => [t.hashtag, i]));
  const placed = auto.filter((t) => order.has(t.hashtag))
    .sort((x, y) => order.get(x.hashtag)! - order.get(y.hashtag)! || rank.get(x.hashtag)! - rank.get(y.hashtag)!);
  const leading: T[] = [];
  const after = new Map<number, T[]>();
  let anchor: number | null = null;
  for (const t of auto) {
    if (order.has(t.hashtag)) { anchor = t.hashtag; continue; }
    if (anchor === null) leading.push(t);
    else {
      const list = after.get(anchor);
      if (list) list.push(t);
      else after.set(anchor, [t]);
    }
  }
  return [...leading, ...placed.flatMap((t) => [t, ...(after.get(t.hashtag) ?? [])])];
}

/**
 * The collection's series, and the likenesses to ask about. Only titles
 * sharing an artist or a group are compared (a title crediting nobody joins
 * no series). A pair the user said is not one series is never joined; a pair
 * they said is one series always is.
 */
export function findSeries(titles: readonly WorkCandidate[], decisions: SeriesDecisions = {}): SeriesFound {
  const byHashtag = new Map(titles.map((t) => [t.hashtag, t]));
  const notSeries = new Set<string>();
  for (const [a, b] of decisions.notSeries ?? []) notSeries.add(pairKey(a, b));
  const prepared = new Map(titles.map((t) => [t.hashtag, prepareName(t)]));
  const strict = unionFind();
  const maybe: [number, number][] = [];
  for (const [a, b] of pairsOf(blocks(titles).byPerson, new Set())) {
    if (notSeries.has(pairKey(a.hashtag, b.hashtag))) continue;
    const r = relationPrepared(prepared.get(a.hashtag)!, prepared.get(b.hashtag)!);
    if (r === "series") strict.union(a.hashtag, b.hashtag);
    else if (r === "maybe") maybe.push(a.hashtag < b.hashtag ? [a.hashtag, b.hashtag] : [b.hashtag, a.hashtag]);
  }
  for (const [a, b] of decisions.series ?? []) {
    if (byHashtag.has(a) && byHashtag.has(b) && !notSeries.has(pairKey(a, b))) strict.union(a, b);
  }
  const inOrder = (hs: readonly number[]) => orderParts(hs.map((h) => byHashtag.get(h)!), prepared, decisions.order).map((t) => t.hashtag);
  const series = strict.groups().map(inOrder).sort((x, y) => Math.min(...x) - Math.min(...y));

  // A suggestion joins what the strict rule left apart: titles, or whole series.
  const loose = unionFind();
  const links = new Map<number, [number, number][]>();
  const pending = maybe.filter(([a, b]) => strict.find(a) !== strict.find(b));
  for (const [a, b] of pending) loose.union(strict.find(a), strict.find(b));
  for (const link of pending) {
    const root = loose.find(strict.find(link[0]));
    const list = links.get(root);
    if (list) list.push(link);
    else links.set(root, [link]);
  }
  const members = new Map<number, number[]>();
  for (const t of titles) {
    const root = loose.find(strict.find(t.hashtag));
    if (!links.has(root)) continue;
    const list = members.get(root);
    if (list) list.push(t.hashtag);
    else members.set(root, [t.hashtag]);
  }
  const suggestions = [...links].map(([root, ls]) => ({
    members: inOrder(members.get(root)!),
    links: ls.sort((x, y) => x[0] - y[0] || x[1] - y[1]),
  })).sort((x, y) => Math.min(...x.members) - Math.min(...y.members));
  return { series, suggestions };
}
