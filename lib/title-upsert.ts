import { Prisma } from "./generated/prisma/client";
import type { ScrapeResult } from "./scrape-payload";
import { TITLE_LIMIT } from "./usage-limits";

// The statement that files a scraped title (lib/titles.ts upsertScrapedTitle).
// It lives on its own so prisma/migration.test.ts can run the statement the app
// runs against a real database: this module opens no connection.
//
// Keyed by where the title comes from (migration 9). An nhentai title's
// hashtag is its gallery id; any other site's title keeps the key it was given
// on first save, or draws a new one from the sequence — COALESCE
// short-circuits, so a re-scrape burns no key. Being a single
// INSERT … ON CONFLICT, two saves of one new title cannot both allocate a row.
//
// A re-scrape refreshes what the page shows and keeps what it no longer shows.
// The reader stores 0 pages, no date and no cover when a page does not show
// them (nothing is invented), and the page read now may show less than the one
// read before: Hitomi's gallery page has no page count, which the old adapter
// read from the gallery's script. So, as with total_works on entities, a 0, a
// null and an "" mean "this reading did not say" and never clobber a value an
// earlier reading found. A first save stores what it has.
//
// alterName is user-managed (set manually via updateAlterName) — the scrape
// path never writes it, neither on create nor on re-scrape.
//
// Call under userWriteLockSql in the same transaction: a per-user count must
// see earlier commits before it decides to admit a new row. EXISTS keeps all
// existing identities writable, even for collections already over the cap.
// PostgreSQL's conflict update sets xmax; xmax=0 identifies only a fresh insert
// so the caller charges the commit budget only for that case, atomically.
export function titleUpsertSql(userId: string, s: ScrapeResult): Prisma.Sql {
  const key = s.source === "nhentai"
    ? Prisma.sql`${Number(s.source_id)}`
    : Prisma.sql`COALESCE(
        (SELECT hashtag FROM titles WHERE user_id = ${userId} AND source = ${s.source} AND source_id = ${s.source_id}),
        nextval('titles_foreign_hashtag_seq'))`;
  return Prisma.sql`
    INSERT INTO titles (user_id, hashtag, source, source_id, url, title_name, full_title, image_link, pages, uploaded_at)
    SELECT ${userId}, ${key}, ${s.source}, ${s.source_id}, ${s.url}, ${s.title_name}, ${s.full_title ?? ""},
            ${s.image_link}, ${s.pages}, ${s.uploaded_at}::date
    WHERE EXISTS (SELECT 1 FROM titles WHERE user_id = ${userId} AND source = ${s.source} AND source_id = ${s.source_id})
       OR (SELECT COUNT(*) FROM titles WHERE user_id = ${userId}) < ${TITLE_LIMIT}
    ON CONFLICT (user_id, source, source_id) DO UPDATE SET
      url = EXCLUDED.url,
      title_name = EXCLUDED.title_name,
      full_title = COALESCE(NULLIF(EXCLUDED.full_title, ''), titles.full_title),
      image_link = COALESCE(NULLIF(EXCLUDED.image_link, ''), titles.image_link),
      pages = COALESCE(NULLIF(EXCLUDED.pages, 0), titles.pages),
      uploaded_at = COALESCE(EXCLUDED.uploaded_at, titles.uploaded_at)
    RETURNING hashtag, (xmax = 0) AS created
  `;
}

// The five join tables a title's entities hang off. Identifiers are literals
// from this table, never input, so embedding them with Prisma.raw is safe.
export const LINK_TABLES = {
  artists: { table: "titlestoartists", id: "id_artist" },
  groups: { table: "titlestogroups", id: "id_group" },
  characters: { table: "titlestocharacters", id: "id_character" },
  parodies: { table: "titlestoparodies", id: "id_parodie" },
  tags: { table: "titlestotags", id: "id_tag" },
} as const;
export type LinkKind = keyof typeof LINK_TABLES;

// Points one title's links of one kind at exactly `ids`, touching only what
// changed: a DELETE of the links that are gone, an INSERT … ON CONFLICT DO
// NOTHING of the ones that are new. Run inside the upsertScrapedTitle
// transaction, after the entity upserts.
//
// Not delete-everything-and-reinsert, which is what this replaced. The
// migration-3/6 statement triggers on titlestotags recompute avg_tag_value for
// every title sharing a touched tag — with broad tags most of the collection,
// and each of those UPDATEs rewrites the row and all its indexes (the column is
// indexed, so none is HOT). Delete-and-reinsert touched every tag twice on every
// save, even a re-scrape that changed nothing. Here an unchanged link is in
// neither statement: rows skipped by DO NOTHING are not in the trigger's
// transition table, so a re-scrape that changed nothing recomputes nothing.
// prisma/migration.test.ts runs these statements against the real triggers.
//
// The deferred orphan sweep (migration 4) is unaffected: it still runs at
// commit and still only reaps entities that really lost their last link.
export function relinkSql(userId: string, hashtag: number, kind: LinkKind, ids: readonly number[]): Prisma.Sql[] {
  const { table, id } = LINK_TABLES[kind];
  const keep = [...new Set(ids)];
  const where = Prisma.sql`user_id = ${userId} AND hashtag = ${hashtag}`;
  if (keep.length === 0) return [Prisma.sql`DELETE FROM ${Prisma.raw(table)} WHERE ${where}`];
  return [
    Prisma.sql`DELETE FROM ${Prisma.raw(table)} WHERE ${where} AND ${Prisma.raw(id)} NOT IN (${Prisma.join(keep)})`,
    Prisma.sql`
      INSERT INTO ${Prisma.raw(table)} (user_id, hashtag, ${Prisma.raw(id)})
      VALUES ${Prisma.join(keep.map((v) => Prisma.sql`(${userId}, ${hashtag}, ${v})`))}
      ON CONFLICT DO NOTHING
    `,
  ];
}
