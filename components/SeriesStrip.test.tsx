// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../app/actions", () => ({ getSeriesAction: vi.fn(), leaveSeriesAction: vi.fn() }));
import { getSeriesAction, leaveSeriesAction } from "../app/actions";
import { SeriesStrip } from "./SeriesStrip";
import type { Item } from "../lib/data";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const part = (hashtag: number, titleName: string, readCount = 0): Item => ({
  hashtag, source: "nhentai", sourceId: String(hashtag), url: `https://nhentai.net/g/${hashtag}/`,
  titleName, alterName: "", imageLink: "", pages: 20, uploadedAt: null, addedAt: 1, readCount, lastReadAt: null,
  tags: [], artists: ["kumo"], groups: [], parodies: [], characters: [],
});
const PARTS = [part(10, "Kaze no Oka", 2), part(20, "Kaze no Oka 2"), part(30, "Kaze no Oka 3")];

function strip(item = PARTS[1]) {
  const props = { onOpen: vi.fn(), onError: vi.fn(), onLeft: vi.fn() };
  render(<SeriesStrip item={item} {...props} />);
  return props;
}

describe("SeriesStrip", () => {
  it("lists the parts in reading order, marks this one and the read ones, and opens another", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(PARTS);
    const h = strip();
    const list = await screen.findByRole("region", { name: "Series of 3 parts" });
    expect(list.textContent).toContain("series · 3 parts · 1 read");
    expect(getSeriesAction).toHaveBeenCalledWith(20);
    const buttons = screen.getAllByRole("button", { name: /^Part / });
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Part 1: Kaze no Oka, read", "Part 2: Kaze no Oka 2, unread (this one)", "Part 3: Kaze no Oka 3, unread",
    ]);
    expect(buttons[1].getAttribute("aria-current")).toBe("true");
    fireEvent.click(buttons[1]);
    expect(h.onOpen).not.toHaveBeenCalled();
    fireEvent.click(buttons[2]);
    expect(h.onOpen).toHaveBeenCalledExactlyOnceWith(PARTS[2]);
  });

  it("shows nothing for a title on its own", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue([]);
    strip();
    await waitFor(() => expect(getSeriesAction).toHaveBeenCalled());
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("takes the title out of its series after asking, and tells the gallery", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(PARTS);
    vi.mocked(leaveSeriesAction).mockResolvedValue({ ok: true });
    const h = strip();
    fireEvent.click(await screen.findByRole("button", { name: "not part of this series…" }));
    expect(screen.getByText("Take #20 out of this series for good?")).toBeTruthy();
    expect(leaveSeriesAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "take it out" }));
    await screen.findByText(/Taken out of the series/);
    expect(leaveSeriesAction).toHaveBeenCalledExactlyOnceWith(20);
    expect(h.onLeft).toHaveBeenCalledOnce();
  });

  it("reports a refusal and keeps the strip", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(PARTS);
    vi.mocked(leaveSeriesAction).mockResolvedValue({ error: "This title is no longer part of a series." });
    const h = strip();
    fireEvent.click(await screen.findByRole("button", { name: "not part of this series…" }));
    fireEvent.click(screen.getByRole("button", { name: "take it out" }));
    await waitFor(() => expect(h.onError).toHaveBeenCalledWith("This title is no longer part of a series."));
    expect(h.onLeft).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Series of 3 parts" })).toBeTruthy();
  });
});
