// Favourite artists, groups, tags, parodies and characters: the shapes and
// rules every side shares. Client-safe — the gallery's stars, the /favorites
// page and the server (lib/favorites.ts) all go through here.
//
// A favourite is a NAME of one kind, in the same folded form the collection
// stores entities in (normalizeEntityName), so a star in a title's details and
// the collection's own "quill hoza" are one thing. Its links are pages for that
// name on any site, at most one per site; nothing here knows any site.

import { ENTITY_KINDS, normalizeEntityName, type EntityKind } from "./scrape-payload";

export type FavoriteKind = EntityKind;
export const FAVORITE_KINDS = ENTITY_KINDS;

/** Per account. Sign-up is open, so the table is bounded like everything else. */
export const FAVORITE_LIMIT = 1000;
/** Pages kept for one name: one per site. */
export const MAX_FAVORITE_LINKS = 16;
/** Same as the entity name columns. */
export const MAX_FAVORITE_NAME = 255;

/** In the order /favorites lists them: who made it first, what it is about last. */
export const FAVORITE_ORDER: readonly FavoriteKind[] = ["artists", "groups", "parodies", "characters", "tags"];

export const KIND_LABEL: Record<FavoriteKind, { one: string; many: string }> = {
  artists: { one: "artist", many: "Artists" },
  groups: { one: "group", many: "Groups" },
  parodies: { one: "parody", many: "Parodies" },
  characters: { one: "character", many: "Characters" },
  tags: { one: "tag", many: "Tags" },
};

export function isFavoriteKind(v: unknown): v is FavoriteKind {
  return typeof v === "string" && (FAVORITE_KINDS as readonly string[]).includes(v);
}

/** A name as favourites store it, or null when nothing usable is left. */
export function favoriteName(raw: string): string | null {
  const name = normalizeEntityName(raw);
  return name && name.length <= MAX_FAVORITE_NAME ? name : null;
}

/** The key the gallery's stars look a name up by. */
export const favoriteKey = (kind: FavoriteKind, name: string) => `${kind}:${name}`;

export type FavoriteLink = { site: string; url: string };

/** One favourite as /favorites shows it. */
export type FavoriteView = {
  kind: FavoriteKind;
  name: string;
  /** Its pages, one per site: the ones saved with it, then the collection's own. */
  links: FavoriteLink[];
  /** How many titles in the collection carry it. */
  titles: number;
};

// "My titles" opens the gallery on one name: /?filter=<kind>:<name>. The
// gallery applies it and strips it, the way it does /?add=.
export const FILTER_PARAM = "filter";

export function filterHref(kind: FavoriteKind, name: string): string {
  return `/?${FILTER_PARAM}=${encodeURIComponent(`${kind}:${name}`)}`;
}

export function readFilterParam(search: string): { kind: FavoriteKind; name: string } | null {
  const raw = new URLSearchParams(search).get(FILTER_PARAM);
  const at = raw?.indexOf(":") ?? -1;
  if (!raw || at < 0) return null;
  const kind = raw.slice(0, at);
  const name = favoriteName(raw.slice(at + 1));
  return isFavoriteKind(kind) && name ? { kind, name } : null;
}
