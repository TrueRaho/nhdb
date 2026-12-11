// Bulk re-scrape of titles through the running app's /api/scrape, so DB writes
// and Next cache invalidation happen in one place. The app must be running
// (pnpm dev / pnpm start; APP_URL, default http://localhost:3000).
//
// Usage:
//   pnpm rescrape               # only titles with zero tags (likely broken scrapes)
//   pnpm rescrape --all         # every title (refreshes counts, pages, links)
//   pnpm rescrape --full-title  # titles with no full printed title yet (saved
//                               # before migration 9e; a title whose site prints
//                               # only its name stays empty and is picked again)
//   pnpm rescrape --list        # print targets without scraping
//   pnpm rescrape --limit=20    # cap the number of titles processed
//
// Required: NHDB_SESSION_COOKIE, your signed-in browser's Cookie header — the
// titles re-scraped are that account's — and DATABASE_URL, which the target
// list is read from.
// The scrape runs on the account's own scraper hosts (registered on /account).
// A production build ignores SCRAPER_SERVICE_URL*, so a production app needs
// a registered host; under `pnpm dev` with none, the env vars (or, failing
// those, the in-process scraper) stand in.
// Each scrape spends the account's scrape budget (120/hour). On a 429 the
// script waits for Retry-After and tries the same title again, so a long
// --all run pauses at the limit instead of failing every title after it.
// Set VERCEL_AUTOMATION_BYPASS_SECRET when APP_URL targets a Vercel deployment with Deployment Protection.
import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { retryAfterMs } from "./lib/retry-after";

config({ path: [".env.local", ".env"], quiet: true });

const APP_URL = process.env.APP_URL ?? "http://localhost:3000";
// Optional Vercel Deployment Protection bypass; when unset, no extra headers are sent.
const BYPASS_SECRET = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const bypassHeaders: Record<string, string> = BYPASS_SECRET
  ? { "x-vercel-protection-bypass": BYPASS_SECRET, "x-vercel-set-bypass-cookie": "true" }
  : {};
const DELAY_MS = 2500;
const REQUEST_TIMEOUT_MS = 60_000; // one hung route must not stall the whole loop
// A title still refused after this many budget waits is counted as failed:
// something other than the hourly window is saying no.
const MAX_WAITS_PER_TITLE = 3;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const duration = (ms: number) => ms >= 60_000 ? `${Math.ceil(ms / 60_000)} min` : `${Math.ceil(ms / 1000)} s`;

const args = process.argv.slice(2);
const all = args.includes("--all");
const fullTitle = args.includes("--full-title");
const listOnly = args.includes("--list");
const limitArg = args.find((a) => a.startsWith("--limit="));
// A malformed --limit= parses to NaN, and rows.slice(0, NaN) would silently
// process ZERO titles — treat it as "no limit" instead.
const parsedLimit = limitArg ? parseInt(limitArg.split("=")[1], 10) : Infinity;
const limit = Number.isNaN(parsedLimit) ? Infinity : parsedLimit;

async function main() {
  const cookie = process.env.NHDB_SESSION_COOKIE?.trim();
  if (!cookie) throw new Error("Set NHDB_SESSION_COOKIE to a signed-in browser Cookie header");
  const sessionResponse = await fetch(`${APP_URL}/api/auth/get-session`, {
    headers: { ...bypassHeaders, Cookie: cookie },
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!sessionResponse.ok) throw new Error(`Session lookup failed (HTTP ${sessionResponse.status})`);
  const session = await sessionResponse.json() as {
    session?: { userId?: string };
    user?: { id?: string; emailVerified?: boolean };
  } | null;
  const userId = session?.user?.id;
  if (!userId || session?.session?.userId !== userId || session.user?.emailVerified !== true) {
    throw new Error("A verified signed-in session is required");
  }
  const sql = neon(process.env.DATABASE_URL!);
  const rows = (all
    ? await sql`SELECT hashtag, source, source_id, url, title_name FROM titles WHERE user_id = ${userId} ORDER BY hashtag`
    : fullTitle
    ? await sql`SELECT hashtag, source, source_id, url, title_name FROM titles WHERE user_id = ${userId} AND full_title = '' ORDER BY hashtag`
    : await sql`
        SELECT hashtag, source, source_id, url, title_name FROM titles t
        WHERE t.user_id = ${userId}
          AND NOT EXISTS (SELECT 1 FROM titlestotags tt WHERE tt.user_id = t.user_id AND tt.hashtag = t.hashtag)
        ORDER BY hashtag
      `) as { hashtag: number; source: string; source_id: string; url: string | null; title_name: string }[];
  // The title's page is what /api/scrape reads; a row the pre-9a app wrote has
  // no url, and its legacy `source:id` is still something the route parses.
  // The hashtag of a title from another site is only the collection's key.
  const ref = (r: (typeof rows)[number]) => r.url ?? `${r.source}:${r.source_id}`;

  const targets = rows.slice(0, limit);
  console.log(`${rows.length} titles ${all ? "total" : fullTitle ? "without a full title" : "without tags"}, processing ${targets.length}`);
  if (listOnly) {
    for (const r of targets) console.log(`${ref(r)}  ${r.title_name}`);
    return;
  }

  // --full-title: titles whose site prints nothing beyond the name stay without
  // one, and come up again on the next run. Counted apart, so "updated" means it.
  let ok = 0, fail = 0, nameOnly = 0;
  for (const [i, r] of targets.entries()) {
    const label = `[${i + 1}/${targets.length}] ${ref(r)}`;
    try {
      let answer: { scraped?: { full_title?: string } } = {};
      for (let waits = 0; ; waits++) {
        const res = await fetch(`${APP_URL}/api/scrape`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...bypassHeaders, Cookie: cookie },
          redirect: "error",
          body: JSON.stringify({ input: ref(r), persist: true }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.ok) {
          answer = await res.json().catch(() => ({}));
          break;
        }
        const err = await res.json().catch(() => ({}));
        if (res.status === 429 && waits < MAX_WAITS_PER_TITLE) {
          const ms = retryAfterMs(res.headers.get("retry-after"));
          console.log(`… ${label}: ${err.error ?? "rate limited"} Waiting ${duration(ms)}, then retrying.`);
          await sleep(ms);
          continue;
        }
        throw new Error(`HTTP ${res.status} ${err.error ?? ""}`.trim());
      }
      if (fullTitle && !answer.scraped?.full_title) {
        nameOnly++;
        console.log(`· ${label}  ${r.title_name}  (the site prints no more than the name)`);
      } else {
        ok++;
        console.log(`✓ ${label}  ${r.title_name}`);
      }
    } catch (e) {
      fail++;
      console.error(`✗ ${label}: ${e instanceof Error ? e.message : e}`);
    }
    if (i < targets.length - 1) await sleep(DELAY_MS);
  }
  console.log(fullTitle
    ? `done: ${ok} got a full title, ${nameOnly} print only their name (listed again next time), ${fail} failed`
    : `done: ${ok} updated, ${fail} failed`);
  if (fail) process.exitCode = 1;
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((e) => { console.error(e); process.exit(1); });
