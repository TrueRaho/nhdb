// How long `pnpm rescrape` waits after a 429 before retrying the same title.
//
// The route answers an exhausted scrape budget (120/hour, fixed window) with
// Retry-After in whole seconds; HTTP also allows a date. A missing or
// unreadable header gets a minute, so a misbehaving proxy cannot spin the loop.
// The wait is floored at one second and capped at the hourly window plus a
// minute of slack: the route never asks for more, and a bigger number means
// the header is wrong, not that the script should sleep for a day.

export const DEFAULT_WAIT_MS = 60_000;
export const MAX_WAIT_MS = 61 * 60_000;

export function retryAfterMs(header: string | null | undefined, now = Date.now()): number {
  const value = header?.trim();
  let ms: number | null = null;
  if (value && /^\d+$/.test(value)) {
    ms = Number(value) * 1000;
  } else if (value && /[a-z]/i.test(value)) {
    // An HTTP date names its weekday and month; Date.parse alone would also
    // take "-5" or "1.5" as years.
    const at = Date.parse(value);
    if (!Number.isNaN(at)) ms = at - now;
  }
  if (ms === null) return DEFAULT_WAIT_MS;
  return Math.min(Math.max(ms, 1000), MAX_WAIT_MS);
}
