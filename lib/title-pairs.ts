// The user's answers about pairs of titles (migration 9f_title_pairs), as
// connection-free statements shared by lib/duplicates.ts, lib/series.ts and
// the DB-backed tests (prisma/migration.test.ts).
import { Prisma } from "./generated/prisma/client";

export type PairVerdict = "distinct" | "series" | "not_series";

/** Every pair of `ids`, smaller first. */
export function allPairs(ids: readonly number[]): [number, number][] {
  const sorted = [...new Set(ids)].sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) out.push([sorted[i], sorted[j]]);
  return out;
}

/**
 * Store one verdict on each pair. "Not the same work" is only ever added. A
 * series answer replaces the pair's earlier series answer ("one series" after
 * "not a series"), through the partial unique index title_pairs_series_key,
 * and leaves its 'distinct' alone: the two are separate questions.
 *
 * Both titles must still exist (the foreign keys): a title deleted since the
 * page was drawn fails the statement, which the page reports like any failure.
 */
export function pairVerdictSql(userId: string, pairs: readonly (readonly [number, number])[], verdict: PairVerdict): Prisma.Sql {
  if (!userId) throw new Error("Missing user ID");
  const seen = new Set<string>();
  const rows: Prisma.Sql[] = [];
  for (const [x, y] of pairs) {
    const a = Math.min(x, y), b = Math.max(x, y);
    if (a === b || seen.has(`${a}:${b}`)) continue;
    seen.add(`${a}:${b}`);
    rows.push(Prisma.sql`(${userId}, ${a}, ${b}, ${verdict})`);
  }
  if (rows.length === 0) throw new Error("No pairs");
  const onConflict = verdict === "distinct"
    ? Prisma.sql`ON CONFLICT DO NOTHING`
    : Prisma.sql`ON CONFLICT (user_id, a, b) WHERE verdict <> 'distinct'
                 DO UPDATE SET verdict = EXCLUDED.verdict, created_at = NOW()`;
  return Prisma.sql`INSERT INTO title_pairs (user_id, a, b, verdict) VALUES ${Prisma.join(rows)} ${onConflict}`;
}
