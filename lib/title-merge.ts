// Keep one copy of a work saved twice: connection-free statements, shared by
// lib/duplicates.ts and the DB-backed tests (prisma/migration.test.ts), like
// lib/read-log.ts. Run in order, in one transaction, after userWriteLockSql.
import { Prisma } from "./generated/prisma/client";

/**
 * 1. The kept title takes over what the user did with the others: their reads
 *    are added to its count, its last read is the latest of all, its added
 *    date the earliest, and it gets the oldest copy's custom name when it has
 *    none of its own. Returns the kept hashtag, or no row when it is gone.
 * 2. The others' read log moves to it, so the stats keep every read.
 * 3. The others are deleted in ONE statement (the serialized-write contract:
 *    the tag-count triggers are statement-level); the cascade and the
 *    deferred orphan sweep do the rest, as for any delete. Returns what was
 *    deleted.
 */
export function mergeTitlesSql(userId: string, keep: number, drop: readonly number[]): Prisma.Sql[] {
  if (!userId) throw new Error("Missing user ID");
  if (drop.length === 0 || drop.includes(keep)) throw new Error("Nothing to merge");
  const others = Prisma.join([...drop]);
  return [
    Prisma.sql`
      WITH d AS (
        SELECT COALESCE(SUM(read_count), 0)::int AS reads, MAX(last_read_at) AS last_read,
               MIN(created_at) AS first_added,
               (ARRAY_AGG(alter_name ORDER BY created_at, hashtag) FILTER (WHERE alter_name <> ''))[1] AS name
        FROM titles WHERE user_id = ${userId} AND hashtag IN (${others})
      )
      UPDATE titles t SET
        read_count = t.read_count + d.reads,
        last_read_at = GREATEST(t.last_read_at, d.last_read),
        created_at = LEAST(t.created_at, d.first_added),
        alter_name = COALESCE(NULLIF(t.alter_name, ''), d.name)
      FROM d WHERE t.user_id = ${userId} AND t.hashtag = ${keep}
      RETURNING t.hashtag
    `,
    Prisma.sql`UPDATE read_logs SET hashtag = ${keep} WHERE user_id = ${userId} AND hashtag IN (${others})`,
    Prisma.sql`DELETE FROM titles WHERE user_id = ${userId} AND hashtag IN (${others}) RETURNING hashtag`,
  ];
}
