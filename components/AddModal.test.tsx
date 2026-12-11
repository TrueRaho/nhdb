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
