import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["playwright-extra", "puppeteer-extra-plugin-stealth", "impit"],
  // /api/scrape imports lib/scraper for one dev-only path (no host registered,
  // NODE_ENV !== "production"), so the tracer packed the in-process scraper's
  // native parts into the deployed function: ~69 MB of @sparticuz/chromium and
  // ~9 MB of impit binaries, about 90 % of an 85 MB bundle. In production that
  // path is unreachable (no host means a 409 before any scrape), and the
  // packages are loaded only by dynamic import inside the in-process scraper, so
  // leaving them out cannot break module load. The standalone scraper host
  // (`pnpm scraper`) is a separate process and is unaffected.
  outputFileTracingExcludes: {
    "/api/scrape": [
      "node_modules/.pnpm/@sparticuz+chromium@*/**",
      "node_modules/.pnpm/impit*/**",
      "node_modules/.pnpm/playwright*/**",
      "node_modules/.pnpm/puppeteer-extra*/**",
      "node_modules/@sparticuz/chromium/**",
      "node_modules/impit*/**",
      "node_modules/playwright*/**",
      "node_modules/puppeteer-extra*/**",
    ],
  },
  cacheComponents: true,
  // Next 16.3+ asks for an explicit choice; false is the prefetching this app
  // was built and measured with (per-link prefetches, `/` refetched on <Link>
  // navigation — see CLAUDE.md). Turning Partial Prefetching on changes what
  // a navigation shows before its request returns, so it is a change of its own.
  partialPrefetching: false,
  images: {
    // Every cover is loaded through the same-origin proxy /api/cover, never from
    // the site's CDN directly: some CDNs serve only requests carrying their own
    // site's Referer, which neither the browser nor the optimizer can send (the
    // optimizer forwards no headers — not the Referer, not the session cookie
    // the proxy checks). So nothing here is optimized, and with no
    // remotePatterns the optimizer is not a second way to fetch those hosts.
    // (Each cover <Image> also says `unoptimized` itself, so it keeps working
    // if this default changes.) There is no cover host allow-list: covers may
    // come from any CDN, and /api/cover checks each fetch instead (public
    // addresses only, byte sniffing, size cap; see lib/cover-proxy.ts).
    unoptimized: true,
  },
};

export default nextConfig;
