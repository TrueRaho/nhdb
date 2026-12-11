import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The network, faked: each test says what "the site" answers, what its host
// name resolves to, and whether a browser is available. No request leaves the
// process and no Chromium is launched.
//   impit              → fetchMock(url, init) answers { status, headers, text() };
//                        a redirect is a 3xx with a Location, which the
//                        scraper must follow itself (it asks for "manual")
//   node:dns/promises  → lookup(host) answers the addresses (public by default)
//   playwright-extra   → launch() rejects (no browser) unless a test installs
//                        the fake browser, whose pages answer from browserServe
const { fetchMock, impitOptions, lookup, launch, browserServe, startProxy } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  impitOptions: vi.fn(),
  lookup: vi.fn<(host: string, opts: unknown) => Promise<{ address: string }[]>>(),
  launch: vi.fn(),
  browserServe: vi.fn<(url: string) => { status?: number; html: string; url?: string }>(),
  startProxy: vi.fn(),
}));
vi.mock("impit", () => ({
  Impit: class {
    constructor(options: unknown) { impitOptions(options); }
    fetch = fetchMock;
  },
}));
vi.mock("node:dns/promises", () => ({ lookup }));
vi.mock("playwright-extra", () => ({ chromium: { use: vi.fn(), launch } }));
vi.mock("puppeteer-extra-plugin-stealth", () => ({ default: () => ({}) }));
vi.mock("./scraper-proxy", () => ({ startScraperProxy: startProxy }));
// The real reader, wrapped so one test can hand the orchestrator a reading the
// write boundary must refuse.
vi.mock("./scrapers/extract", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./scrapers/extract")>();
  return { ...actual, readPage: vi.fn(actual.readPage) };
});

import { API_USER_AGENT, closeScraper, looksLikeChallenge, scrapeTitle, ScrapeError } from "./scraper";
import { readPage } from "./scrapers/extract";

function answer(body: string, { status = 200, url, location, headers }: {
  status?: number; url?: string; location?: string; headers?: Record<string, string>;
} = {}) {
  return { status, url: url ?? "", headers: new Headers({ ...headers, ...(location ? { location } : {}) }), text: async () => body };
}
const redirect = (location: string, status = 302) => answer("", { status, location });

/** Serve these pages by address; anything else is a 404. */
function site(pages: Record<string, string | { body: string; status?: number; headers?: Record<string, string> } | { redirect: string }>) {
  fetchMock.mockImplementation(async (url: string) => {
    const page = pages[url];
    if (page === undefined) return answer("", { status: 404, url });
    if (typeof page === "string") return answer(page, { url });
    return "redirect" in page ? redirect(page.redirect) : answer(page.body, { status: page.status, url, headers: page.headers });
  });
}

// A browser whose pages answer from browserServe.
function installBrowser() {
  launch.mockImplementation(async () => ({
    on: vi.fn(),
    isConnected: () => true,
    close: vi.fn(async () => {}),
    newContext: async () => ({
      route: async () => {},
      newPage: async () => {
        let served: { status?: number; html: string; url?: string } = { html: "" };
        let at = "about:blank";
        return {
          goto: async (url: string) => {
            served = browserServe(url);
            at = served.url ?? url;
            return { status: () => served.status ?? 200 };
          },
          url: () => at,
          title: async () => served.html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "",
          content: async () => served.html,
          waitForLoadState: async () => {},
          close: async () => {},
        };
      },
    }),
  }));
}

const fixture = (name: string) =>
  readFileSync(join(fileURLToPath(new URL(".", import.meta.url)), "scrapers", "fixtures", name), "utf8");

// The reader is generic, so one page shape serves every site in these tests.
const galleryPage = (title = "Title") => `<!doctype html><html><head><title>${title}</title></head><body>
  <div class="info">
    <div class="cover"><img src="https://i.some-cdn.net/004/42/cover.jpg"></div>
    <h1>${title}</h1>
    <ul>
      <li>Artists: <a href="/artist/foo/">foo</a></li>
      <li>Tags: <a href="/tag/big-breasts/">big breasts <span class="t_badge">5</span></a></li>
      <li>Pages: 24</li>
    </ul>
  </div></body></html>`;

const warningPage = (to: string) => `<!doctype html><html><head><title>Some Title</title></head><body>
  <h1>Content Warning</h1><p>This gallery has been flagged as Offensive For Everyone.</p>
  <p><a href="${to}">View Gallery</a> <a href="/">Get Me Outta Here</a></p></body></html>`;

const HENTAIFOX = galleryPage();
const SITE = "https://doujin-site.com";

// nhentai is asked through its official API first (lib/scraper.ts
// OFFICIAL_APIS); these are the requests for pages.
const pageCalls = () => fetchMock.mock.calls.map((c) => c[0] as string).filter((url) => !url.includes("/api/"));

beforeEach(() => {
  fetchMock.mockReset();
  impitOptions.mockReset();
  lookup.mockReset();
  lookup.mockResolvedValue([{ address: "93.184.216.34" }]);
  launch.mockReset();
  launch.mockRejectedValue(new Error("browserType.launch: Executable doesn't exist"));
  browserServe.mockReset();
  startProxy.mockReset();
  startProxy.mockImplementation(async () => ({ server: "http://127.0.0.1:7777", close: vi.fn(async () => {}) }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("browser proxy lifecycle", () => {
  const fallback = () => {
    fetchMock.mockResolvedValue(answer("", { status: 503 }));
    browserServe.mockReturnValue({ html: galleryPage() });
  };
  const proxy = async () => startProxy.mock.results.at(-1)!.value;

  it("launches with a proxy, reuses it, and closes it with the warm browser", async () => {
    installBrowser(); fallback();
    await scrapeTitle(`${SITE}/gallery/12345/`);
    await scrapeTitle(`${SITE}/gallery/12345/`);
    expect(startProxy).toHaveBeenCalledTimes(2); // impit + warm browser
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({
      proxy: { server: "http://127.0.0.1:7777" },
      args: expect.arrayContaining(["--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"]),
    }));
    await closeScraper();
    expect((await proxy()).close).toHaveBeenCalledTimes(1);
  });

  it("closes a proxy when Chromium cannot launch", async () => {
    fallback();
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "TIMEOUT" });
    expect((await proxy()).close).toHaveBeenCalledTimes(1);
  });

  it("closes both resources when context setup or page acquisition fails", async () => {
    fallback();
    for (const phase of ["context", "route", "page"]) {
      startProxy.mockClear();
      const close = vi.fn(async () => {});
      launch.mockResolvedValue({ on: vi.fn(), close, newContext: async () => {
        if (phase === "context") throw new Error("context failed");
        return {
          route: async () => { if (phase === "route") throw new Error("route failed"); },
          newPage: async () => { throw new Error("page failed"); },
        };
      } });
      await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "TIMEOUT" });
      expect(close).toHaveBeenCalledOnce();
      expect((await proxy()).close).toHaveBeenCalledOnce();
    }
  });

  it("closes the proxy on a crash and creates a new one for the next scrape", async () => {
    installBrowser(); fallback();
    await scrapeTitle(`${SITE}/gallery/12345/`);
    const browser = await launch.mock.results[0].value;
    const disconnect = browser.on.mock.calls.find(([event]: [string]) => event === "disconnected")[1];
    disconnect();
    await Promise.resolve();
    expect((await proxy()).close).toHaveBeenCalledOnce();
    await scrapeTitle(`${SITE}/gallery/12345/`);
    expect(startProxy).toHaveBeenCalledTimes(3); // impit + two browsers
  });
});

afterEach(async () => {
  await closeScraper();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("scrapeTitle: what is fetched", () => {
  it("pins impit through the loopback proxy, reuses it and closes it on shutdown", async () => {
    fetchMock.mockResolvedValue(answer(galleryPage()));
    await scrapeTitle(`${SITE}/gallery/12345/`);
    await scrapeTitle(`${SITE}/gallery/12345/`);
    expect(impitOptions).toHaveBeenCalledExactlyOnceWith({
      browser: "chrome", timeout: 30_000, proxyUrl: "http://127.0.0.1:7777", http3: false,
    });
    expect(startProxy).toHaveBeenCalledOnce();
    const proxy = await startProxy.mock.results[0].value;
    expect(proxy.close).not.toHaveBeenCalled();
    await closeScraper();
    expect(proxy.close).toHaveBeenCalledOnce();
  });

  it("keeps the impit proxy alive during a concurrent scrape, then closes it when idle", async () => {
    vi.useFakeTimers();
    let finish!: (value: ReturnType<typeof answer>) => void;
    fetchMock.mockResolvedValueOnce(answer(galleryPage()))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = scrapeTitle(`${SITE}/gallery/12345/`);
    const second = scrapeTitle(`${SITE}/gallery/12346/`);
    await first;
    const proxy = await startProxy.mock.results[0].value;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(proxy.close).not.toHaveBeenCalled();
    finish(answer(galleryPage()));
    await second;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(proxy.close).toHaveBeenCalledOnce();
  });

  it("closes impit's proxy when client construction fails before browser fallback", async () => {
    impitOptions.mockImplementationOnce(() => { throw new Error("invalid browser profile"); });
    installBrowser();
    browserServe.mockReturnValue({ html: galleryPage() });
    expect((await scrapeTitle(`${SITE}/gallery/12345/`)).via).toBe("fallback");
    const proxy = await startProxy.mock.results[0].value;
    expect(proxy.close).toHaveBeenCalledOnce();
  });
  it("refuses an oversized browser document before extraction", async () => {
    fetchMock.mockResolvedValue(answer("", { status: 503 }));
    installBrowser();
    browserServe.mockReturnValue({ html: galleryPage() + " ".repeat(5 * 1024 * 1024) });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ name: "ScrapeError", code: "NOT_FOUND", message: expect.stringMatching(/size|large/i) });
  });

  it("returns a typed refusal for a pathological DOM in both layers", async () => {
    const html = `<html><body>${"<div>".repeat(5000)}<h1>Some Title</h1><p>Pages:24</p>${"</div>".repeat(5000)}</body></html>`;
    fetchMock.mockResolvedValue(answer(html));
    installBrowser();
    browserServe.mockReturnValue({ html });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ name: "ScrapeError", code: "NOT_FOUND", message: expect.stringMatching(/depth/) });
  });

  it("fetches a legacy site's canonical page, not the pasted reader page", async () => {
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    const { scraped, via } = await scrapeTitle("https://nhentai.net/g/177013/5/?utm_source=x#top");
    expect(pageCalls()).toEqual(["https://nhentai.net/g/177013/"]);
    expect(via).toBe("impit");
    expect(scraped).toMatchObject({
      source: "nhentai", source_id: "177013", url: "https://nhentai.net/g/177013/", title_name: "Title", pages: 24,
    });
  });

  it("reads E-Hentai's gallery page itself, gid and token in the id", async () => {
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    const { scraped } = await scrapeTitle("https://e-hentai.org/g/899557/edd545586a/?p=1");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://e-hentai.org/g/899557/edd545586a/");
    expect(init?.method).toBeUndefined(); // a plain GET of the page — no API call
    expect(scraped).toMatchObject({ source: "ehentai", source_id: "899557/edd545586a", url: "https://e-hentai.org/g/899557/edd545586a/" });
  });

  it("reads a bare id as nhentai and legacy ref text as its site's canonical page", async () => {
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    await scrapeTitle("177013");
    await scrapeTitle("hitomi:1234567");
    await scrapeTitle("pururin:88048");
    expect(pageCalls()).toEqual([
      "https://nhentai.net/g/177013/",
      "https://hitomi.la/galleries/1234567.html",
      "https://pururin.me/gallery/88048/x",
    ]);
  });

  it("fetches any other site's page as pasted, without its fragment and tracking parameters", async () => {
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    const { scraped } = await scrapeTitle(`${SITE}/gallery/12345/?utm_source=tw&fbclid=abc#comments`);
    expect(fetchMock.mock.calls[0][0]).toBe(`${SITE}/gallery/12345/`);
    expect(scraped).toMatchObject({ source: "doujin-site.com", source_id: "12345", url: `${SITE}/gallery/12345/` });
    // Entity links are stored absolute, on the title's site.
    expect(scraped.artists).toEqual([{ name: "foo", link: `${SITE}/artist/foo/`, total_works: 0 }]);
    expect(scraped.tags).toEqual([{ name: "big breasts", link: `${SITE}/tag/big-breasts/`, total_works: 5 }]);
  });

  it("files a www. address under the bare site", async () => {
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    const { scraped } = await scrapeTitle("https://www.doujin-site.com/gallery/12345/");
    expect(fetchMock.mock.calls[0][0]).toBe("https://www.doujin-site.com/gallery/12345/");
    expect(scraped).toMatchObject({ source: "doujin-site.com", source_id: "12345" });
  });

  it("takes a ref and fetches its url, but refuses one whose url names another title", async () => {
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    const url = `${SITE}/gallery/12345/`;
    await expect(scrapeTitle({ source: "doujin-site.com", id: "12345", url })).resolves.toMatchObject({ scraped: { source_id: "12345" } });
    expect(fetchMock.mock.calls[0][0]).toBe(url);
    fetchMock.mockClear();
    await expect(scrapeTitle({ source: "doujin-site.com", id: "999", url })).rejects.toMatchObject({ code: "BAD_INPUT" });
    await expect(scrapeTitle({ source: "other-site.com", id: "12345", url })).rejects.toMatchObject({ code: "BAD_INPUT" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses input that is not a title link, without resolving or fetching anything", async () => {
    for (const input of [
      "https://hentaifox.com/search/?q=quill+mfnd",
      "https://hitomi.la/search.html?quill%20mfnd",
      "https://doujin-site.com/tag/big-breasts/",
      "https://doujin-site.com/",
      "http://169.254.169.254/latest/meta-data/",
      "https://[::1]/gallery/1/",
      "https://localhost/gallery/1/",
      "https://doujin-site.com:8443/gallery/12345/",
      "https://user:pw@doujin-site.com/gallery/12345/",
      "file:///etc/passwd",
      "just some words",
      "",
    ]) {
      await expect(scrapeTitle(input), input).rejects.toMatchObject({ code: "BAD_INPUT" });
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("scrapeTitle: public addresses only", () => {
  it("refuses a host that resolves to a private address, before fetching it", async () => {
    for (const address of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "::1", "::ffff:169.254.169.254", "fd00::1"]) {
      lookup.mockResolvedValueOnce([{ address }]);
      await expect(scrapeTitle(`${SITE}/gallery/12345/`), address).rejects.toMatchObject({
        code: "BAD_INPUT",
        message: expect.stringMatching(/private address/),
      });
    }
    expect(lookup).toHaveBeenCalledWith("doujin-site.com", { all: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a host when any one of its addresses is private", async () => {
    lookup.mockResolvedValueOnce([{ address: "93.184.216.34" }, { address: "192.168.1.10" }]);
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "BAD_INPUT" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a site that does not resolve as not found, without fetching", async () => {
    // A dead mirror is a verdict about the title (404), not malformed input —
    // and not the 400 an outdated scraper host answers with.
    lookup.mockRejectedValueOnce(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }));
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/Could not resolve doujin-site\.com/),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks every followed link too", async () => {
    // The warning's link stays on the site, on a subdomain pointed inward.
    lookup.mockImplementation(async (host) => [{ address: host === "internal.doujin-site.com" ? "10.1.2.3" : "93.184.216.34" }]);
    site({ [`${SITE}/gallery/12345/`]: warningPage("https://internal.doujin-site.com/gallery/12345/") });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "BAD_INPUT" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenLastCalledWith("internal.doujin-site.com", { all: true });
  });
});

describe("scrapeTitle: where the page landed", () => {
  it.each([
    ["hentai2read:morning_ledger_tayeanr", "https://hentai2read.com/morning_ledger_tayeanr/", "https://hentai2read.com/doujinshi/80791-morning-ledger-tayeanr", "morning_ledger_tayeanr"],
    [`${SITE}/trial_note_book/`, `${SITE}/trial_note_book/`, `${SITE}/manga/86958-trial-note-book/`, "trial_note_book"],
  ])("L1.12: keeps the old identity when %s redirects to its numeric slug", async (input, oldUrl, landed, oldId) => {
    site({ [oldUrl]: { redirect: landed }, [landed]: galleryPage("Some Title") });
    const { scraped } = await scrapeTitle(input);
    expect(scraped.source_id).toBe(oldId);
    expect(scraped.url).toBe(oldUrl);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([oldUrl, landed]);
  });

  it.each([
    ["some_book_title", "86958-other-book-title"],
    ["short", "86958-short"],
    ["some_book_title", "86958-not-somebook-title"],
  ])("L1.12: refuses ambiguous or different slug redirects %s → %s", async (slug, segment) => {
    const from = `${SITE}/${slug}/`;
    site({ [from]: { redirect: `${SITE}/manga/${segment}/` } });
    await expect(scrapeTitle(from)).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringMatching(/now redirects/) });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks impit not to follow redirects — the scraper follows them itself", async () => {
    site({ "https://hentaifox.com/gallery/42/": HENTAIFOX });
    await scrapeTitle("hentaifox:42");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("does not follow a redirect off the site", async () => {
    site({ "https://hentaifox.com/gallery/42/": { redirect: "https://ads.example/landing" } });
    await expect(scrapeTitle("hentaifox:42")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/redirected off the site/),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never sends a request to where a redirect into a private network points", async () => {
    // An IP literal is not a site's address at all.
    for (const to of ["http://127.0.0.1:8899/admin/reboot", "http://169.254.169.254/latest/meta-data/", "http://[::1]/"]) {
      fetchMock.mockReset();
      site({ [`${SITE}/gallery/12345/`]: { redirect: to } });
      await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([`${SITE}/gallery/12345/`]);
    }
    // A name on the same site that resolves privately passes the site check,
    // and is refused by the address check before it is fetched.
    lookup.mockImplementation(async (host) => [{ address: host === "router.doujin-site.com" ? "192.168.1.1" : "93.184.216.34" }]);
    fetchMock.mockReset();
    site({ [`${SITE}/gallery/12345/`]: { redirect: "http://router.doujin-site.com/gallery/12345/" } });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "BAD_INPUT" });
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([`${SITE}/gallery/12345/`]);
    expect(launch).not.toHaveBeenCalled();
  });

  it("does not file a successor gallery under the id that redirected to it", async () => {
    // IMHentai answers a replaced gallery with a 301 to its successor.
    site({ "https://hentaifox.com/gallery/42/": { redirect: "https://hentaifox.com/gallery/43/" } });
    await expect(scrapeTitle("hentaifox:42")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/now redirects to hentaifox 43 — add that one instead/),
    });
    site({ [`${SITE}/gallery/12345/`]: { redirect: "/gallery/12346/" } });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/now redirects to doujin-site 12346/),
    });
  });

  it("reads the site's own canonical form of the same title", async () => {
    site({
      "https://hentaifox.com/gallery/42/": { redirect: "https://hentaifox.com/gallery/42" },
      "https://hentaifox.com/gallery/42": HENTAIFOX,
    });
    await expect(scrapeTitle("hentaifox:42")).resolves.toMatchObject({ scraped: { source_id: "42" } });
    // A redirect to the site's mobile host is the same site and the same id;
    // the title keeps the address it was read at.
    site({
      [`${SITE}/gallery/12345/`]: { redirect: "https://m.doujin-site.com/gallery/12345/" },
      "https://m.doujin-site.com/gallery/12345/": HENTAIFOX,
    });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).resolves.toMatchObject({
      scraped: { source: "doujin-site.com", source_id: "12345", url: "https://m.doujin-site.com/gallery/12345/" },
    });
  });

  it("gives up on an endless redirect chain without reading anything", async () => {
    fetchMock.mockImplementation(async (url: string) => redirect(`${url.replace(/\?.*/, "")}?n=${Math.random()}`));
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it("maps a 404 or 410 to NOT_FOUND without opening a browser", async () => {
    fetchMock.mockResolvedValue(answer("", { status: 404, url: "https://hitomi.la/x" }));
    await expect(scrapeTitle("https://hitomi.la/galleries/9.html")).rejects.toMatchObject({ code: "NOT_FOUND" });
    fetchMock.mockResolvedValue(answer("", { status: 410 }));
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(launch).not.toHaveBeenCalled();
  });
});

describe("scrapeTitle: following", () => {
  it("follows a content warning's link to the gallery, and keeps a legacy title's canonical url", async () => {
    const gallery = "https://e-hentai.org/g/8958199/cae9a87857/";
    site({
      [gallery]: warningPage(`${gallery}?nw=session`),
      [`${gallery}?nw=session`]: galleryPage("Some Title"),
    });
    const { scraped, via } = await scrapeTitle(gallery);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([gallery, `${gallery}?nw=session`]);
    expect(via).toBe("impit");
    expect(scraped).toMatchObject({ source: "ehentai", source_id: "8958199/cae9a87857", url: gallery, title_name: "Some Title" });
  });

  it("goes from another site's reader page to its gallery, and keeps the gallery's address", async () => {
    site({
      [`${SITE}/read/12345/3`]: `<!doctype html><html><head><title>Some Title - Page 3</title></head><body>
        <div class="reader-bar"><a href="/gallery/12345/">Some Title</a> <span>3 / 24</span></div>
        <img id="image" src="https://cdn.doujin-site.com/12345/3.jpg"></body></html>`,
      [`${SITE}/gallery/12345/`]: galleryPage("Some Title"),
    });
    const { scraped } = await scrapeTitle(`${SITE}/read/12345/3`);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([`${SITE}/read/12345/3`, `${SITE}/gallery/12345/`]);
    expect(scraped).toMatchObject({ source: "doujin-site.com", source_id: "12345", url: `${SITE}/gallery/12345/` });
  });

  it("follows at most two links", async () => {
    // Every page is another warning pointing one step further.
    fetchMock.mockImplementation(async (url: string) => {
      const step = Number(new URL(url).searchParams.get("step") ?? 0);
      return answer(warningPage(`${SITE}/gallery/12345/?step=${step + 1}`), { url });
    });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/is not a title page: it kept redirecting between pages/),
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("scrapeTitle: the browser layer", () => {
  it("uses the browser when impit is challenged", async () => {
    installBrowser();
    fetchMock.mockResolvedValue(answer("<html><head><title>Just a moment...</title></head><body></body></html>", { status: 403 }));
    browserServe.mockReturnValue({ html: HENTAIFOX });
    const { scraped, via } = await scrapeTitle("hentaifox:42");
    expect(via).toBe("fallback");
    expect(browserServe).toHaveBeenCalledWith("https://hentaifox.com/gallery/42/");
    expect(scraped).toMatchObject({ source: "hentaifox", source_id: "42", title_name: "Title", pages: 24 });
  });

  it("uses the browser when impit's page only becomes a title once its scripts run", async () => {
    // Hitomi serves an empty template and fills it in the browser.
    installBrowser();
    const url = "https://hitomi.la/galleries/8367076.html";
    site({ [url]: fixture("hitomi-shell.html") });
    browserServe.mockReturnValue({ html: fixture("hitomi-gallery.html") });
    const { scraped, via } = await scrapeTitle(url);
    expect(via).toBe("fallback");
    expect(scraped).toMatchObject({
      source: "hitomi", source_id: "8367076", url, title_name: "Morning Ledger Djxieas", uploaded_at: "2024-02-11",
    });
    expect(scraped.artists.map((a) => a.name)).toContain("quill uspn");
  });

  it("reports why a static page is not a title when no browser is available", async () => {
    fetchMock.mockResolvedValue(answer(fixture("hitomi-shell.html")));
    await expect(scrapeTitle("https://hitomi.la/galleries/8367076.html")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/^hitomi 8367076 on hitomi\.la is not a title page: the page has no title data/),
    });
    expect(launch).toHaveBeenCalled();
  });

  it("L1.13: retains the browser failure cause after impit cannot read a client-rendered page", async () => {
    fetchMock.mockResolvedValue(answer(fixture("hitomi-shell.html")));
    await expect(scrapeTitle("https://hitomi.la/galleries/8367076.html")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/the page has no title data.*browser fallback also failed:.*Executable doesn't exist/),
    });
  });

  it("refuses a listing the browser cannot turn into a title either", async () => {
    installBrowser();
    const listing = `<html><body><div class="list"><h1>Big Breasts Selection</h1>${Array.from({ length: 8 }, (_, i) =>
      `<a href="/gallery/${200 + i}/"><img src="https://cdn.doujin-site.com/${200 + i}/thumb.jpg"></a>`).join("")}</div></body></html>`;
    fetchMock.mockResolvedValue(answer(listing));
    browserServe.mockReturnValue({ html: listing });
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/is not a title page: the page lists other titles/),
    });
  });

  it("says so when impit was blocked and there is no browser to fall back to", async () => {
    fetchMock.mockResolvedValue(answer("Service Unavailable", { status: 503 }));
    await expect(scrapeTitle(`${SITE}/gallery/12345/`)).rejects.toMatchObject({
      code: "TIMEOUT",
      message: expect.stringMatching(/impit was blocked and the browser fallback also failed: could not acquire a browser page/),
    });
  });

  it("applies the same rules to what the browser got: 404, a redirect off the site, a challenge it cannot pass", async () => {
    installBrowser();
    fetchMock.mockResolvedValue(answer("", { status: 503 }));

    browserServe.mockReturnValue({ status: 404, html: "" });
    await expect(scrapeTitle("hentaifox:42")).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringMatching(/not found \(404\)/) });

    browserServe.mockReturnValue({ html: HENTAIFOX, url: "https://ads.example/landing" });
    await expect(scrapeTitle("hentaifox:42")).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringMatching(/redirected off the site/) });

    browserServe.mockReturnValue({ html: "<html><head><title>Just a moment...</title></head><body></body></html>" });
    await expect(scrapeTitle("hentaifox:42")).rejects.toMatchObject({
      code: "CLOUDFLARE",
      message: expect.stringMatching(/impit was blocked and the browser fallback also failed: Cloudflare challenge detected/),
    });
  });
});

describe("scrapeTitle: the write boundary", () => {
  const reading = (over: Record<string, unknown> = {}) => ({
    kind: "gallery" as const,
    title: {
      title_name: "Title", full_title: "", image_link: "", pages: 24, uploaded_at: null,
      tags: [], artists: [], groups: [], characters: [], parodies: [], ...over,
    },
  });

  it("fails at the scraper, with the reason, when a reading would not be storable", async () => {
    // More pages than the write boundary accepts: the reading itself
    // succeeded, the payload it produced would not be storable.
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    vi.mocked(readPage).mockReturnValueOnce(reading({ pages: 100_001 }));
    const err = await scrapeTitle("hentaifox:42").catch((e) => e);
    expect(err).toBeInstanceOf(ScrapeError);
    expect(err.code).toBe("TIMEOUT");
    expect(err.message).toMatch(/^read an unusable title from hentaifox 42 on hentaifox\.com: Invalid scrape payload: pages/);
  });

  it("hands back what the boundary made of the reading: names folded, off-site links dropped", async () => {
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    vi.mocked(readPage).mockReturnValueOnce(reading({
      tags: [
        { name: "Big  Breasts", link: "https://hentaifox.com/tag/big-breasts/", total_works: 3 },
        { name: "smuggled", link: "https://evil.example/tag/x/", total_works: 0 },
      ],
    }));
    const { scraped } = await scrapeTitle("hentaifox:42");
    expect(scraped.tags).toEqual([
      { name: "big breasts", link: "https://hentaifox.com/tag/big-breasts/", total_works: 3 },
      { name: "smuggled", link: "", total_works: 0 },
    ]);
  });
});

describe("looksLikeChallenge", () => {
  it("recognizes Cloudflare interstitials", () => {
    expect(looksLikeChallenge("<title>Just a moment...</title>")).toBe(true);
    expect(looksLikeChallenge("<title>Attention Required! | Cloudflare</title>")).toBe(true);
    expect(looksLikeChallenge(`<div id="cf-browser-verification"></div>`)).toBe(true);
    expect(looksLikeChallenge(`<script src="/cdn-cgi/challenge-platform/x.js"></script>`)).toBe(true);
  });

  it("passes a normal gallery page", () => {
    expect(looksLikeChallenge(HENTAIFOX)).toBe(false);
  });

  it("only inspects the head of the document", () => {
    // The marker scan is capped at 4KB — gallery comments mentioning the
    // phrases must not flag a real page.
    const page = HENTAIFOX + " ".repeat(5000) + "just a moment";
    expect(looksLikeChallenge(page)).toBe(false);
  });
});

describe("scrapeTitle: nhentai's official API, then the page's data, then the browser's gate", () => {
  const GATE_URL = "https://nhentai.net/g/612904/";
  const API_URL = "https://nhentai.net/api/v2/galleries/612904";
  const CDN_URL = "https://nhentai.net/api/v2/cdn";
  const GATE = fixture("nhentai-age-gate.html");
  // The same gallery object the fixture page embeds, as the API answers it.
  const apiAnswer = () => {
    const wrapper = GATE.match(/data-url="\/api\/v2\/galleries\/612904[^"]*">([^<]*)<\/script>/)![1];
    return (JSON.parse(wrapper) as { body: string }).body;
  };
  const CDN = JSON.stringify({ image_servers: ["https://i1.nhentai.net"], thumb_servers: ["https://t1.nhentai.net", "https://t2.nhentai.net"] });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await closeScraper();
  });

  it("reads the title from the official API, with the cover on its thumbnail server", async () => {
    site({ [API_URL]: apiAnswer(), [CDN_URL]: CDN });
    const { scraped, via } = await scrapeTitle(GATE_URL);
    expect(via).toBe("impit");
    expect(pageCalls()).toEqual([]);
    expect(scraped).toMatchObject({
      source: "nhentai", source_id: "612904", url: GATE_URL, title_name: "Paper Lantern Uwqmte",
      // The API's whole English title, brackets and all, beside the pretty one.
      full_title: "(C103) [Quill Mbrt (Quill Hoza)] Paper Lantern Uwqmte (Quill Dmfa) [English]",
      pages: 31, uploaded_at: "2023-11-14", image_link: "https://t1.nhentai.net/galleries/9031577/cover.jpg",
    });
    expect(scraped.tags.map((t) => t.name)).toEqual(["full color", "glasses", "ponytail", "kimono"]);
    expect(scraped.artists).toEqual([{ name: "quill hoza", link: "https://nhentai.net/artist/quill-hoza/", total_works: 85 }]);
    expect(scraped.characters.map((c) => c.name)).toEqual(["penxoqa", "penzurt"]);
  });

  // What each request carried, by address.
  const sent = () => new Map(fetchMock.mock.calls.map(([url, init]) => [
    String(url), (init as { headers: Record<string, string> }).headers,
  ]));

  it("sends this host's key to the gallery API only, with a descriptive User-Agent", async () => {
    vi.stubEnv("NHENTAI_API_KEY", "k-12345678");
    site({ [API_URL]: apiAnswer(), [CDN_URL]: CDN });
    await scrapeTitle(GATE_URL);
    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).toMatch(/\/api\/v2\//);
      expect(init).toMatchObject({ redirect: "manual", headers: { "User-Agent": API_USER_AGENT } });
    }
    expect(sent().get(API_URL)?.Authorization).toBe("Key k-12345678");
    // The server list is public: no key goes with it.
    expect(sent().get(CDN_URL)?.Authorization).toBeUndefined();
  });

  it("prefers the user's key from /account to this host's own", async () => {
    vi.stubEnv("NHENTAI_API_KEY", "k-12345678");
    site({ [API_URL]: apiAnswer(), [CDN_URL]: CDN });
    await scrapeTitle(GATE_URL, { apiKey: "user-key-0001" });
    expect(sent().get(API_URL)?.Authorization).toBe("Key user-key-0001");
  });

  it("asks anonymously when no key is set, and ignores one that could not be a key", async () => {
    vi.stubEnv("NHENTAI_API_KEY", "two words");
    site({ [API_URL]: apiAnswer(), [CDN_URL]: CDN });
    await scrapeTitle(GATE_URL, { apiKey: "short" });
    expect(sent().get(API_URL)?.Authorization).toBeUndefined();
  });

  it("never sends a key with a page, or to another site", async () => {
    site({ [API_URL]: { body: "{}", status: 503 }, [CDN_URL]: CDN, [GATE_URL]: GATE });
    await scrapeTitle(GATE_URL, { apiKey: "user-key-0001" });
    expect(sent().get(GATE_URL)?.Authorization).toBeUndefined();
    expect(sent().get(GATE_URL)?.["User-Agent"]).toBeUndefined();
    fetchMock.mockClear();
    fetchMock.mockResolvedValue(answer(HENTAIFOX));
    await scrapeTitle("hentaifox:42", { apiKey: "user-key-0001" });
    expect([...sent().values()].some((h) => h?.Authorization)).toBe(false);
  });

  it("backs off the API after a 429 for as long as Retry-After says, reading pages meanwhile", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      site({ [API_URL]: { body: "{}", status: 429, headers: { "Retry-After": "30" } }, [CDN_URL]: CDN, [GATE_URL]: GATE });
      await scrapeTitle(GATE_URL);
      await scrapeTitle(GATE_URL);
      const apiCalls = () => fetchMock.mock.calls.filter(([url]) => String(url) === API_URL).length;
      expect(apiCalls()).toBe(1);
      expect(pageCalls()).toEqual([GATE_URL, GATE_URL]);
      vi.setSystemTime(Date.now() + 31_000);
      site({ [API_URL]: apiAnswer(), [CDN_URL]: CDN });
      await scrapeTitle(GATE_URL);
      expect(apiCalls()).toBe(2);
      expect(pageCalls()).toEqual([GATE_URL, GATE_URL]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the page's embedded data when the API is rate-limited", async () => {
    site({ [API_URL]: { body: '{"error":"Too Many Requests"}', status: 429 }, [CDN_URL]: CDN, [GATE_URL]: GATE });
    const { scraped, via } = await scrapeTitle(GATE_URL);
    expect(via).toBe("impit");
    expect(pageCalls()).toEqual([GATE_URL]);
    expect(scraped).toMatchObject({ title_name: "Paper Lantern Uwqmte", pages: 31, image_link: "https://t1.nhentai.net/galleries/9031577/cover.jpg" });
  });

  it("never takes another gallery's answer from the API for this one", async () => {
    const other = JSON.parse(apiAnswer()) as { id: number };
    other.id = 598811;
    site({ [API_URL]: JSON.stringify(other), [CDN_URL]: CDN, [GATE_URL]: GATE });
    const { scraped } = await scrapeTitle(GATE_URL);
    expect(pageCalls()).toEqual([GATE_URL]);
    expect(scraped.source_id).toBe("612904");
  });

  it("answers a date-of-birth gate in the browser when neither the API nor the page's data says enough", async () => {
    const bare = GATE.replace(/<script type="application\/json"[\s\S]*?<\/script>/g, "");
    site({ [GATE_URL]: bare });
    const filled: Record<string, string> = {};
    let submitted = false;
    launch.mockImplementation(async () => ({
      on: vi.fn(),
      isConnected: () => true,
      close: vi.fn(async () => {}),
      newContext: async () => ({
        route: async () => {},
        newPage: async () => {
          const field = (selector: string) => {
            const token = selector.match(/autocomplete~="([^"]+)"/)?.[1] ?? "";
            const present = !submitted && ["bday-year", "bday-month", "bday-day"].includes(token);
            return {
              count: async () => (present ? 1 : 0),
              fill: async (value: string) => { filled[token] = value; },
              getAttribute: async () => "text",
              evaluate: async () => { submitted = true; return true; },
            };
          };
          return {
            goto: async () => ({ status: () => 200 }),
            url: () => GATE_URL,
            title: async () => (submitted ? "Paper Lantern Uwqmte" : ""),
            content: async () => (submitted ? galleryPage("Paper Lantern Uwqmte") : bare),
            waitForLoadState: async () => {},
            locator: (selector: string) => ({ first: () => field(selector) }),
            close: async () => {},
          };
        },
      }),
    }));
    const { scraped, via } = await scrapeTitle(GATE_URL);
    expect(via).toBe("fallback");
    expect(filled).toEqual({ "bday-year": "1990", "bday-month": "01", "bday-day": "01" });
    expect(scraped.title_name).toBe("Paper Lantern Uwqmte");
  });

  it("keeps a browser that cannot start to one line in the error", async () => {
    site({ [GATE_URL]: GATE.replace(/<script type="application\/json"[\s\S]*?<\/script>/g, "") });
    launch.mockRejectedValue(new Error("browserType.launch: Executable doesn't exist at /x/chrome\n╔══════╗\n║ Looks like Playwright was just installed ║\n╚══════╝"));
    const err = await scrapeTitle(GATE_URL).then(() => { throw new Error("expected a failure"); }, (e: Error) => e);
    expect(err.message).toMatch(/Executable doesn't exist at \/x\/chrome$/);
    expect(err.message).not.toContain("╔");
  });
});
