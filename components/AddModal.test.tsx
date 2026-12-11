// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_SCRAPER_HOST, NO_SCRAPER_HOST_MESSAGE } from "../lib/scraper-config";
vi.mock("./ScrapeJobsProvider", () => ({ useScrapeJobs: vi.fn() }));
import { useScrapeJobs } from "./ScrapeJobsProvider";
import { AddModal } from "./AddModal";
afterEach(cleanup);

describe("add flow scraper setup", () => {
  const jobsMock = (failed: boolean) => vi.mocked(useScrapeJobs).mockReturnValue({
    jobs: failed ? [{ key: "nhentai:101", input: "101", status: "error", error: NO_SCRAPER_HOST_MESSAGE, errorCode: NO_SCRAPER_HOST }] : [],
    scrapingCount: 0, readyCount: 0, startScrape: vi.fn(), dismiss: vi.fn(), retry: vi.fn(), commitReady: vi.fn(),
  });

  it("links to setup before scraping when the account has no host", () => {
    jobsMock(false);
    render(<AddModal open onClose={vi.fn()} recentAdds={[]} hasScraperHost={false} />);
    expect(screen.getByRole("link", { name: "Set one up on your account page" }).getAttribute("href")).toBe("/account");
  });

  it("says nothing about setup once a host is saved", () => {
    jobsMock(false);
    render(<AddModal open onClose={vi.fn()} recentAdds={[]} hasScraperHost />);
    expect(screen.queryByRole("link", { name: "Set one up on your account page" })).toBeNull();
  });

  it("links to setup on a no-host error even when the page thought a host was saved", () => {
    // A host removed in another tab: the job's answer is what counts.
    jobsMock(true);
    render(<AddModal open onClose={vi.fn()} recentAdds={[]} hasScraperHost />);
    expect(screen.getByText(NO_SCRAPER_HOST_MESSAGE)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Set up a scraper host" }).getAttribute("href")).toBe("/account");
  });
});

describe("add list: the same work under another id", () => {
  const item = (hashtag: number, alterName = "") => ({
    hashtag, source: "nhentai", sourceId: String(hashtag), url: `https://nhentai.net/g/${hashtag}/`,
    titleName: "Tsuki no Niwa", alterName, imageLink: "", pages: 30, tags: [], artists: ["kumo"], groups: [],
    characters: [], parodies: [], uploadedAt: 10, addedAt: 0, readCount: 0, lastReadAt: null,
  });
  const withJob = (sameAs?: ReturnType<typeof item>[], seriesParts?: number) => vi.mocked(useScrapeJobs).mockReturnValue({
    jobs: [{ key: "nhentai:170000", input: "170000", status: "ready", item: item(170000), sameAs, seriesParts }],
    scrapingCount: 0, readyCount: 1, startScrape: vi.fn(), dismiss: vi.fn(), retry: vi.fn(), commitReady: vi.fn(),
  });

  it("names the copy already kept on the row being reviewed", () => {
    withJob([item(160000, "Garden")]);
    render(<AddModal open onClose={vi.fn()} recentAdds={[]} hasScraperHost />);
    expect(screen.getByText("same work already in your library: #160000 “Garden” · 30p")).toBeTruthy();
  });

  it("says nothing for a title with no copy", () => {
    withJob();
    render(<AddModal open onClose={vi.fn()} recentAdds={[]} hasScraperHost />);
    expect(screen.queryByText(/same work already/)).toBeNull();
    expect(screen.queryByText(/continues a series/)).toBeNull();
  });

  it("says when the title continues a series already saved", () => {
    withJob(undefined, 2);
    render(<AddModal open onClose={vi.fn()} recentAdds={[]} hasScraperHost />);
    expect(screen.getByText("continues a series: 2 parts already in your library")).toBeTruthy();
  });
});
