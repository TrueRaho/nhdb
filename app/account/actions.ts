"use server";

import { requireUserId } from "../../lib/session";
import {
  listScraperEndpoints,
  replaceScraperEndpoints,
  ScraperConfigError,
  SCRAPER_ENDPOINT_LIMIT,
  type ScraperEndpointInput,
  type ScraperEndpointView,
} from "../../lib/scraper-endpoints";
import { ApiKeyError, saveApiKey } from "../../lib/api-keys";
import { MAX_API_KEY_LENGTH } from "../../lib/api-key";

export type SaveEndpointsResult =
  | { ok: true; endpoints: ScraperEndpointView[] }
  | { ok: false; error: string };

/**
 * Replace the caller's scraper host list.
 *
 * Like every action here, the owner comes from the session — the rows carry no
 * user id and could not be trusted if they did. The whole list arrives at once
 * because that is how it is stored (see lib/scraper-endpoints.ts).
 *
 * Validation errors come back as a value rather than a thrown error: a typo in
 * a URL is an expected outcome of a settings form, and the screen needs to show
 * it next to the field rather than as a crashed action.
 */
export async function saveScraperEndpointsAction(rows: ScraperEndpointInput[]): Promise<SaveEndpointsResult> {
  const userId = await requireUserId();

  if (!Array.isArray(rows)) return { ok: false, error: "Invalid request" };
  if (rows.length > SCRAPER_ENDPOINT_LIMIT) {
    return { ok: false, error: `At most ${SCRAPER_ENDPOINT_LIMIT} scraper hosts` };
  }
  // Re-checked here rather than trusted from the client: this is a public POST
  // endpoint, and `secret` in particular is three-valued (string / "" / null)
  // with very different meanings, so a wrong type must not reach the DAL.
  for (const row of rows) {
    if (!row || typeof row !== "object") return { ok: false, error: "Invalid request" };
    if (typeof row.url !== "string") return { ok: false, error: "Invalid request" };
    if (row.label !== undefined && typeof row.label !== "string") return { ok: false, error: "Invalid request" };
    if (row.secret !== null && typeof row.secret !== "string") return { ok: false, error: "Invalid request" };
  }

  try {
    await replaceScraperEndpoints(userId, rows);
  } catch (e) {
    if (e instanceof ScraperConfigError) return { ok: false, error: e.message };
    console.error("saving scraper endpoints failed:", e);
    return { ok: false, error: "Could not save. Try again." };
  }
  // Read back rather than echoing the input: the stored form is normalised
  // (trailing slashes dropped, labels trimmed) and hasSecret is derived.
  return { ok: true, endpoints: await listScraperEndpoints(userId) };
}

export type SaveApiKeyResult =
  | { ok: true; hasKey: boolean }
  | { ok: false; error: string };

/**
 * Save the caller's nhentai API key, or remove it with `""`.
 *
 * The key is never echoed back: the answer says only whether one is saved,
 * which is all the form ever shows (see lib/api-keys.ts).
 */
export async function saveApiKeyAction(key: string): Promise<SaveApiKeyResult> {
  const userId = await requireUserId();

  // A public POST endpoint: re-check the type, and refuse a body far past any
  // key before it is trimmed or encrypted.
  if (typeof key !== "string" || key.length > MAX_API_KEY_LENGTH * 4) {
    return { ok: false, error: "Invalid request" };
  }
  try {
    return { ok: true, hasKey: await saveApiKey(userId, key) };
  } catch (e) {
    if (e instanceof ApiKeyError) return { ok: false, error: e.message };
    console.error("saving the API key failed:", e);
    return { ok: false, error: "Could not save. Try again." };
  }
}
