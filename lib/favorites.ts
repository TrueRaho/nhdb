// A user's favourite artists, groups, tags, parodies and characters: store,
// read, and turn a pasted link into one. Shapes and limits: lib/favorite.ts.
//
// Nothing here knows a site. A favourite's pages come from what the scraper
// stored for the name (entity *_link columns, absolute, from whichever site
// wrote last) and from links the user pasted, which are read by the same
// path-word rules as a title page's links (readEntityLink).

import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { Prisma } from "./generated/prisma/client";
import { prisma } from "./db";
import { favoritesTag } from "./cache-tags";
import { userWriteLockSql } from "./usage-budget";
import { parseWebUrl, siteKey, siteName } from "./sources";
import {
  FAVORITE_LIMIT, FAVORITE_KINDS, MAX_FAVORITE_LINKS, favoriteKey, favoriteName, isFavoriteKind,
  type FavoriteKind, type FavoriteLink, type FavoriteView,
} from "./favorite";

export class FavoriteError extends Error {
  name = "ValidationError";
}

// The entity tables, by kind. Identifiers come only from here.
const TABLES: Record<FavoriteKind, { table: string; joins: string; id: string; name: string; link: string }> = {
  artists: { table: "artists", joins: "titlestoartists", id: "id_artist", name: "artist_name", link: "artist_link" },
  groups: { table: "groups", joins: "titlestogroups", id: "id_group", name: "group_name", link: "group_link" },
  characters: { table: "characters", joins: "titlestocharacters", id: "id_character", name: "character_name", link: "character_link" },
  parodies: { table: "parodies", joins: "titlestoparodies", id: "id_parodie", name: "parodie_name", link: "parodie_link" },
  tags: { table: "tags", joins: "titlestotags", id: "id_tag", name: "tag_name", link: "tag_link" },
};

type Entity = { name: string; link: string; titles: number };

/** The collection's own rows for these names: their stored link and title count. */
async function collectionEntities(userId: string, kind: FavoriteKind, names: string[]): Promise<Map<string, Entity>> {
  if (names.length === 0) return new Map();
  const t = TABLES[kind];
  const rows = await prisma.$queryRaw<Entity[]>`
    SELECT e.${Prisma.raw(t.name)} AS name, e.${Prisma.raw(t.link)} AS link, COUNT(j.hashtag)::int AS titles
    FROM ${Prisma.raw(t.table)} e
    LEFT JOIN ${Prisma.raw(t.joins)} j ON j.user_id = e.user_id AND j.${Prisma.raw(t.id)} = e.${Prisma.raw(t.id)}
    WHERE e.user_id = ${userId} AND e.${Prisma.raw(t.name)} IN (${Prisma.join(names)})
    GROUP BY e.${Prisma.raw(t.id)}
  `;
  return new Map(rows.map((r) => [r.name, r]));
}

/** The entity in the collection whose stored page IS this address, if any. */
async function entityAt(userId: string, url: URL): Promise<{ kind: FavoriteKind; name: string } | null> {
  // Stored links are absolute and written by URL.toString(); a pasted copy may
  // differ only by its trailing slash.
  const href = url.toString();
  const candidates = [href, href.endsWith("/") ? href.slice(0, -1) : `${href}/`];
  const union = Prisma.join(FAVORITE_KINDS.map((kind) => {
    const t = TABLES[kind];
    return Prisma.sql`SELECT ${kind}::text AS kind, ${Prisma.raw(t.name)} AS name FROM ${Prisma.raw(t.table)}
      WHERE user_id = ${userId} AND ${Prisma.raw(t.link)} IN (${Prisma.join(candidates)})`;
  }), " UNION ALL ");
  const rows = await prisma.$queryRaw<{ kind: string; name: string }[]>`${union} LIMIT 1`;
  const row = rows[0];
  return row && isFavoriteKind(row.kind) ? { kind: row.kind, name: row.name } : null;
}

const siteOf = (url: URL) => siteKey(url.hostname);

/** Stored links, then the collection's own for a site none of them covers. */
function linksOf(stored: string[], collection: string | undefined): FavoriteLink[] {
  const out: FavoriteLink[] = [];
  const sites = new Set<string>();
  for (const raw of [...stored, collection ?? ""]) {
    const url = parseWebUrl(raw);
    if (!url) continue;
    const site = siteOf(url);
    if (sites.has(site)) continue;
    sites.add(site);
    out.push({ site: siteName(site), url: url.toString() });
  }
  return out;
}

/**
 * Every favourite, with its pages and how many titles carry it.
 *
 * Uncached: /favorites shows it right after a change, and it is a handful of
 * indexed reads.
 */
export async function listFavorites(userId: string): Promise<FavoriteView[]> {
  const rows = await prisma.favorite.findMany({
    where: { userId },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: { kind: true, name: true, links: true },
  });
  const kinds = FAVORITE_KINDS.filter((kind) => rows.some((r) => r.kind === kind));
  const found = new Map(await Promise.all(kinds.map(async (kind) =>
    [kind, await collectionEntities(userId, kind, rows.filter((r) => r.kind === kind).map((r) => r.name))] as const)));
  return rows.flatMap((r) => {
    if (!isFavoriteKind(r.kind)) return [];
    const entity = found.get(r.kind)?.get(r.name);
    return [{ kind: r.kind, name: r.name, links: linksOf(r.links, entity?.link), titles: entity?.titles ?? 0 }];
  });
}

/** Which names are favourites, as favoriteKey strings, for the gallery's stars. */
export async function getFavoriteKeys(userId: string): Promise<string[]> {
  "use cache";
  cacheTag(favoritesTag(userId));
  cacheLife("max");
  const rows = await prisma.favorite.findMany({ where: { userId }, select: { kind: true, name: true } });
  return rows.flatMap((r) => (isFavoriteKind(r.kind) ? [favoriteKey(r.kind, r.name)] : []));
}

/**
 * Add a favourite, or give an existing one another page.
 *
 * A page for a site the favourite already has replaces that site's page: the
 * list stays one link per site. Taken under the user's write lock, so the cap
 * and the link merge cannot race a second tab.
 */
export async function saveFavorite(userId: string, kind: unknown, rawName: string, link?: string): Promise<void> {
  if (!isFavoriteKind(kind)) throw new FavoriteError("Unknown kind of favourite");
  const name = favoriteName(rawName);
  if (!name) throw new FavoriteError("A favourite needs a name");
  let url: URL | null = null;
  if (link) {
    url = parseWebUrl(link);
    if (!url) throw new FavoriteError("That is not a web address");
  }

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(userWriteLockSql(userId));
    const where = { userId_kind_name: { userId, kind, name } };
    const existing = await tx.favorite.findUnique({ where, select: { links: true } });
    if (!existing && await tx.favorite.count({ where: { userId } }) >= FAVORITE_LIMIT) {
      throw new FavoriteError(`At most ${FAVORITE_LIMIT} favourites`);
    }
    let links = existing?.links ?? [];
    if (url) {
      const site = siteOf(url);
      links = [...links.filter((l) => { const u = parseWebUrl(l); return !u || siteOf(u) !== site; }), url.toString()];
      if (links.length > MAX_FAVORITE_LINKS) throw new FavoriteError(`At most ${MAX_FAVORITE_LINKS} sites per favourite`);
    }
    if (existing) await tx.favorite.update({ where, data: { links } });
    else await tx.favorite.create({ data: { userId, kind, name, links } });
  });
}

/** Star a name from the collection, keeping the page the collection has for it. */
export async function starFavorite(userId: string, kind: unknown, rawName: string): Promise<void> {
  if (!isFavoriteKind(kind)) throw new FavoriteError("Unknown kind of favourite");
  const name = favoriteName(rawName);
  if (!name) throw new FavoriteError("A favourite needs a name");
  const link = (await collectionEntities(userId, kind, [name])).get(name)?.link;
  await saveFavorite(userId, kind, name, parseWebUrl(link) ? link : undefined);
}

export async function removeFavorite(userId: string, kind: unknown, rawName: string): Promise<void> {
  const name = favoriteName(rawName);
  if (!isFavoriteKind(kind) || !name) return;
  await prisma.favorite.deleteMany({ where: { userId, kind, name } });
}

/**
 * Add a favourite from a link to its page, on any site.
 *
 * What it is and what it is called come, in order, from what the user typed,
 * from the collection's entity stored at that very address, and from the
 * address's own words. Whatever is still missing is asked for.
 */
export async function saveFavoriteFromLink(
  userId: string, input: { url: string; kind: FavoriteKind | "auto"; name: string },
): Promise<{ kind: FavoriteKind; name: string }> {
  const url = parseWebUrl(input.url.trim());
  if (!url) throw new FavoriteError("Paste a web address (https://…)");
  const known = await entityAt(userId, url);
  // The reader brings cheerio along. Loaded only here, so the gallery's star
  // and the /favorites list never pay for it.
  const { readEntityLink } = await import("./scrapers/extract");
  const read = readEntityLink(url);
  const kind = input.kind !== "auto" ? input.kind : known?.kind ?? read?.kind;
  if (!kind) {
    throw new FavoriteError("Could not tell what this page is. Pick artist, group, tag, parody or character.");
  }
  const name = favoriteName(input.name) ?? (known?.kind === kind ? known.name : null) ?? (read?.name || null);
  if (!name) throw new FavoriteError("Could not read a name from this link. Type it.");
  await saveFavorite(userId, kind, name, url.toString());
  return { kind, name };
}
