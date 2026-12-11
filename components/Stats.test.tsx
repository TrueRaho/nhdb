// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../app/actions", () => ({ getStatsAction: vi.fn() }));
import { StatsView } from "./Stats";
import { getStatsAction } from "../app/actions";
import type { Dataset } from "./HeaderFilter";
import type { StatsPayload } from "../lib/titles";

afterEach(cleanup);

const DATASET: Dataset = {
  allTags: ["glasses"], allCharacters: [], allParodies: ["original", "some show"], allArtists: ["quill hoza"], allGroups: [],
  tagCounts: { glasses: 3 }, charCounts: {}, parodyCounts: { original: 5, "some show": 2 },
  artistCounts: { "quill hoza": 3 }, groupCounts: {}, pageMin: 10, pageMax: 40,
};

const months = (counts: number[]) => counts.map((count, idx) => ({ idx, count }));

const STATS = {
  total: 7, totalPages: 180, totalReads: 0, readPages: 0, unread: 7,
  monthlyReads: months(Array(12).fill(0)),
  hourlyReads: Array.from({ length: 24 }, (_, h) => ({ h, count: 0 })),
  dowReads: Array.from({ length: 7 }, (_, d) => ({ d, count: 0 })),
  pageBuckets: [], additions: [], mostRead: [], recentSessions: [],
} as unknown as StatsPayload;

describe("StatsView", () => {
  it("offers another try when the analysis does not load", async () => {
    vi.mocked(getStatsAction)
      .mockRejectedValueOnce(new Error("socket closed"))
      .mockResolvedValueOnce(STATS);
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<StatsView dataset={DATASET} onTagClick={vi.fn()} />);

    expect((await screen.findByRole("alert")).textContent).toContain("could not load the analysis");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "try again" }));
    });
    expect(getStatsAction).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("library analysis")).toBeTruthy();
  });

  it("claims no peak before anything was read, and keeps original works out of the parodies", async () => {
    vi.mocked(getStatsAction).mockResolvedValueOnce(STATS);
    render(<StatsView dataset={DATASET} onTagClick={vi.fn()} />);

    expect(await screen.findByText("no reading sessions yet")).toBeTruthy();
    expect(screen.queryByText(/peak/)).toBeNull();
    expect(screen.getByText("some show")).toBeTruthy();
    expect(screen.queryByText("original")).toBeNull();
    const count = (label: string) => screen.getByText(label).parentElement!.textContent;
    expect(count("parodies")).toContain("1");
    expect(count("original works")).toContain("5");
  });

  it("speaks of one session in the singular", async () => {
    vi.mocked(getStatsAction).mockResolvedValueOnce({ ...STATS, monthlyReads: months([1, ...Array(11).fill(0)]) });
    render(<StatsView dataset={DATASET} onTagClick={vi.fn()} />);
    expect(await screen.findByText("peak: 1 session a month")).toBeTruthy();
    expect(screen.getByText("1 session in total")).toBeTruthy();
  });
});
