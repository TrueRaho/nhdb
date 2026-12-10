// A user's key for a site's official API. Today that is one site: nhentai,
// the only entry in OFFICIAL_APIS (lib/scraper.ts) that takes a key.
//
// Client-safe and free of server imports: the account form, the save action,
// the scrape route and the scraper host (plain Node) all check a key here.
//
// nhentai does not document what its keys look like, so this checks only what
// can travel safely in an `Authorization: Key <key>` header: visible ASCII, no
// spaces, bounded. Anything else is a paste of the wrong thing.

/** The site whose official API takes the key stored on /account. */
export const API_KEY_SOURCE = "nhentai";
/** Where nhentai hands out keys (from its API docs, /api/v2/docs). */
export const API_KEY_SETTINGS_URL = "https://nhentai.net/user/settings#apikeys";

export const MIN_API_KEY_LENGTH = 8;
export const MAX_API_KEY_LENGTH = 256;
const API_KEY_SHAPE = /^[\x21-\x7e]+$/;

/** The key as it will be sent, or null when the text cannot be one. */
export function normalizeApiKey(input: string): string | null {
  const key = input.trim();
  if (key.length < MIN_API_KEY_LENGTH || key.length > MAX_API_KEY_LENGTH) return null;
  return API_KEY_SHAPE.test(key) ? key : null;
}
