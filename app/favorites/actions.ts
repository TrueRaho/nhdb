"use server";

import { updateTag } from "next/cache";
import { requireUserId } from "../../lib/session";
import { favoritesTag } from "../../lib/cache-tags";
import {
  FavoriteError, listFavorites, removeFavorite, saveFavoriteFromLink, starFavorite,
} from "../../lib/favorites";
import { isFavoriteKind, MAX_FAVORITE_NAME, type FavoriteKind, type FavoriteView } from "../../lib/favorite";
import { MAX_URL } from "../../lib/sources";

// Like every action here, the owner comes from the session. Expected failures
// (a link that is not an entity's page, the cap) come back as values, so the
// screen can show them next to the field; Next would redact a thrown message
// in production.

export type FavoritesResult =
  | { ok: true; favorites: FavoriteView[] }
  | { ok: false; error: string };

export type StarResult = { ok: true; on: boolean } | { ok: false; error: string };

function failure(e: unknown, what: string): { ok: false; error: string } {
  if (e instanceof FavoriteError) return { ok: false, error: e.message };
  console.error(`${what} failed:`, e);
  return { ok: false, error: "Could not save. Try again." };
}

const isName = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_FAVORITE_NAME * 4;

/** The star in a title's details: add the name (with the collection's page for it) or remove it. */
export async function setFavoriteAction(kind: FavoriteKind, name: string, on: boolean): Promise<StarResult> {
  const userId = await requireUserId();
  if (!isFavoriteKind(kind) || !isName(name) || typeof on !== "boolean") return { ok: false, error: "Invalid request" };
  try {
    if (on) await starFavorite(userId, kind, name);
    else await removeFavorite(userId, kind, name);
  } catch (e) {
    return failure(e, "starring a favourite");
  }
  updateTag(favoritesTag(userId));
  return { ok: true, on };
}

/** /favorites: add one from a link to its page on any site. */
export async function addFavoriteLinkAction(input: { url: string; kind: FavoriteKind | "auto"; name: string }): Promise<FavoritesResult> {
  const userId = await requireUserId();
  if (!input || typeof input !== "object" || typeof input.url !== "string" || input.url.length > MAX_URL * 2 ||
      !(input.kind === "auto" || isFavoriteKind(input.kind)) || !isName(input.name)) {
    return { ok: false, error: "Invalid request" };
  }
  try {
    await saveFavoriteFromLink(userId, { url: input.url, kind: input.kind, name: input.name });
  } catch (e) {
    return failure(e, "adding a favourite");
  }
  updateTag(favoritesTag(userId));
  return { ok: true, favorites: await listFavorites(userId) };
}

/** /favorites: remove one. */
export async function removeFavoriteAction(kind: FavoriteKind, name: string): Promise<FavoritesResult> {
  const userId = await requireUserId();
  if (!isFavoriteKind(kind) || !isName(name)) return { ok: false, error: "Invalid request" };
  try {
    await removeFavorite(userId, kind, name);
  } catch (e) {
    return failure(e, "removing a favourite");
  }
  updateTag(favoritesTag(userId));
  return { ok: true, favorites: await listFavorites(userId) };
}
