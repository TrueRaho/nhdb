// A user's key for nhentai's official API: store, report, read back.
//
// Stored like a scraper secret (lib/secret-box.ts), and like one it never
// reaches the browser: the form learns only whether a key is saved. The scrape
// route reads it to hand to the user's own scraper hosts with nhentai titles.
//
// Uncached for the same reason as lib/scraper-endpoints.ts: one small indexed
// read, and a saved key has to apply to the very next scrape.

import "server-only";
import { prisma } from "./db";
import { open, seal, SecretBoxError } from "./secret-box";
import { API_KEY_SOURCE, MAX_API_KEY_LENGTH, MIN_API_KEY_LENGTH, normalizeApiKey } from "./api-key";

export class ApiKeyError extends Error {
  name = "ValidationError";
}

const where = (userId: string) => ({ userId_source: { userId, source: API_KEY_SOURCE } });

export async function hasApiKey(userId: string): Promise<boolean> {
  const row = await prisma.apiKey.findUnique({ where: where(userId), select: { userId: true } });
  return row !== null;
}

/**
 * Save the user's key, or remove it with `""`. Returns whether one is now saved.
 *
 * Validated before it is sealed: the stored value goes out in an HTTP header,
 * so a line break or a space must not get as far as the database.
 */
export async function saveApiKey(userId: string, input: string): Promise<boolean> {
  if (input === "") {
    await prisma.apiKey.deleteMany({ where: { userId, source: API_KEY_SOURCE } });
    return false;
  }
  const key = normalizeApiKey(input);
  if (!key) {
    throw new ApiKeyError(
      `That does not look like an API key: expected ${MIN_API_KEY_LENGTH}–${MAX_API_KEY_LENGTH} characters, no spaces`,
    );
  }
  let keyEnc: string;
  try {
    keyEnc = seal(key);
  } catch (cause) {
    throw new ApiKeyError(cause instanceof SecretBoxError ? cause.message : "Could not store the key");
  }
  await prisma.apiKey.upsert({
    where: where(userId),
    create: { userId, source: API_KEY_SOURCE, keyEnc },
    update: { keyEnc },
  });
  return true;
}

/**
 * The user's key, for the scrape route, or null.
 *
 * A key that will not decrypt is reported and skipped. Unlike a scraper
 * secret, scraping without it is safe: nhentai's API is public, and the key
 * buys only a higher rate limit.
 */
export async function readApiKey(userId: string): Promise<string | null> {
  const row = await prisma.apiKey.findUnique({ where: where(userId), select: { keyEnc: true } });
  if (!row) return null;
  try {
    return open(row.keyEnc);
  } catch {
    console.error(`a user's ${API_KEY_SOURCE} API key will not decrypt — scraping without it`);
    return null;
  }
}
