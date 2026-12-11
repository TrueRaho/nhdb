// The collection's names and credits, as lib/title-relation.ts compares them:
// read once for /duplicates and the series index, or only for titles crediting
// some people when a title is being added.

import "server-only";
import { Prisma } from "./generated/prisma/client";
import { prisma } from "./db";
import type { WorkCandidate } from "./title-relation";

type CandidateRow = {
  hashtag: number; title_name: string; full_title: string; uploaded_at: Date | null; artists: string[]; groups: string[];
};

export interface CandidateFilter {
  artists: string[];
  groups: string[];
  /** The title being added, when it is already saved: not compared with itself. */
  not?: { source: string; id: string };
}

export async function readWorkCandidates(userId: string, only?: CandidateFilter): Promise<WorkCandidate[]> {
  const filter = only
    ? Prisma.sql`AND (
        EXISTS (SELECT 1 FROM titlestoartists ta JOIN artists a ON a.user_id = ta.user_id AND a.id_artist = ta.id_artist
                WHERE ta.user_id = t.user_id AND ta.hashtag = t.hashtag
                  AND a.artist_name IN (${Prisma.join(only.artists.length ? only.artists : [""])}))
        OR EXISTS (SELECT 1 FROM titlestogroups tg JOIN groups g ON g.user_id = tg.user_id AND g.id_group = tg.id_group
                WHERE tg.user_id = t.user_id AND tg.hashtag = t.hashtag
                  AND g.group_name IN (${Prisma.join(only.groups.length ? only.groups : [""])}))
      )
      ${only.not ? Prisma.sql`AND NOT (t.source = ${only.not.source} AND t.source_id = ${only.not.id})` : Prisma.empty}`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
    SELECT t.hashtag, t.title_name, t.full_title, t.uploaded_at,
      ARRAY(SELECT a.artist_name FROM titlestoartists ta
            JOIN artists a ON a.user_id = ta.user_id AND a.id_artist = ta.id_artist
            WHERE ta.user_id = t.user_id AND ta.hashtag = t.hashtag) AS artists,
      ARRAY(SELECT g.group_name FROM titlestogroups tg
            JOIN groups g ON g.user_id = tg.user_id AND g.id_group = tg.id_group
            WHERE tg.user_id = t.user_id AND tg.hashtag = t.hashtag) AS groups
    FROM titles t
    WHERE t.user_id = ${userId} ${filter}
  `);
  return rows.map((r) => ({
    hashtag: r.hashtag,
    titleName: r.title_name,
    fullTitle: r.full_title,
    uploadedAt: r.uploaded_at ? new Date(r.uploaded_at).getTime() : null,
    artists: r.artists,
    groups: r.groups,
  }));
}
