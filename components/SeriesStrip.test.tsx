// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../app/actions", () => ({
  getSeriesAction: vi.fn(), leaveSeriesAction: vi.fn(), moveSeriesPartAction: vi.fn(), resetSeriesOrderAction: vi.fn(),
  joinSeriesAction: vi.fn(), queryTitlesAction: vi.fn(),
}));
import {
  getSeriesAction, joinSeriesAction, leaveSeriesAction, moveSeriesPartAction, queryTitlesAction, resetSeriesOrderAction,
} from "../app/actions";
import { SeriesStrip } from "./SeriesStrip";
import type { Item } from "../lib/data";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const part = (hashtag: number, titleName: string, readCount = 0, series?: Item["series"]): Item => ({
  hashtag, source: "nhentai", sourceId: String(hashtag), url: `https://nhentai.net/g/${hashtag}/`,
  titleName, alterName: "", imageLink: "", pages: 20, uploadedAt: null, addedAt: 1, readCount, lastReadAt: null,
  tags: [], artists: ["kumo"], groups: [], parodies: [], characters: [], ...(series ? { series } : {}),
});
const PARTS = [part(10, "Kaze no Oka", 2), part(20, "Kaze no Oka 2"), part(30, "Kaze no Oka 3")];
const ALONE = part(40, "Tsuki no Niwa");
const series = (parts: Item[], customOrder = false) => ({ parts, customOrder });

function strip(item = PARTS[1]) {
  const props = { onOpen: vi.fn(), onError: vi.fn(), onChange: vi.fn() };
  render(<SeriesStrip item={item} {...props} />);
  return props;
}

/** Type into the picker's search and let its debounce run. */
async function searchFor(text: string, found: Item[]) {
  vi.mocked(queryTitlesAction).mockResolvedValue({ items: found, total: found.length });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  vi.useRealTimers();
}

describe("SeriesStrip", () => {
  it("lists the parts in reading order, marks this one and the read ones, and opens another", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(series(PARTS));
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

  it("offers a title on its own a way into a series", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(series([]));
    strip(ALONE);
    const region = await screen.findByRole("region", { name: "Series" });
    expect(region.textContent).toContain("add to a series…");
    expect(screen.queryByRole("button", { name: /^Part / })).toBeNull();
  });

  it("takes the title out of its series after asking, and tells the gallery", async () => {
    vi.mocked(getSeriesAction).mockResolvedValueOnce(series(PARTS)).mockResolvedValueOnce(series([]));
    vi.mocked(leaveSeriesAction).mockResolvedValue({ ok: true });
    const h = strip();
    fireEvent.click(await screen.findByRole("button", { name: "not part of this series…" }));
    expect(screen.getByText("Take #20 out of this series for good?")).toBeTruthy();
    expect(leaveSeriesAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "take it out" }));
    await screen.findByText(/Taken out of the series/);
    expect(leaveSeriesAction).toHaveBeenCalledExactlyOnceWith(20);
    expect(h.onChange).toHaveBeenCalledOnce();
    // Now on its own, it can join a series again.
    expect(screen.getByRole("button", { name: "add to a series…" })).toBeTruthy();
  });

  it("reports a refusal and keeps the strip", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(series(PARTS));
    vi.mocked(leaveSeriesAction).mockResolvedValue({ error: "This title is no longer part of a series." });
    const h = strip();
    fireEvent.click(await screen.findByRole("button", { name: "not part of this series…" }));
    fireEvent.click(screen.getByRole("button", { name: "take it out" }));
    await waitFor(() => expect(h.onError).toHaveBeenCalledWith("This title is no longer part of a series."));
    expect(h.onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Series of 3 parts" })).toBeTruthy();
  });

  it("moves this part earlier or later, and says where it is now", async () => {
    vi.mocked(getSeriesAction)
      .mockResolvedValueOnce(series(PARTS))
      .mockResolvedValueOnce(series([PARTS[1], PARTS[0], PARTS[2]], true));
    vi.mocked(moveSeriesPartAction).mockResolvedValue({ ok: true });
    const h = strip();
    await screen.findByRole("region", { name: "Series of 3 parts" });
    expect(screen.queryByRole("button", { name: "automatic order" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move this part earlier" }));
    await screen.findByText("This part is now 1 of 3.");
    expect(moveSeriesPartAction).toHaveBeenCalledExactlyOnceWith(20, -1);
    expect(h.onChange).toHaveBeenCalledOnce();
    // First now: it cannot go earlier; the order is the user's, so it can be undone.
    expect((screen.getByRole("button", { name: "Move this part earlier" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move this part later" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getAllByRole("button", { name: /^Part / })[0].getAttribute("aria-current")).toBe("true");
  });

  it("goes back to the order the names give", async () => {
    vi.mocked(getSeriesAction)
      .mockResolvedValueOnce(series([PARTS[2], PARTS[0], PARTS[1]], true))
      .mockResolvedValueOnce(series(PARTS));
    vi.mocked(resetSeriesOrderAction).mockResolvedValue({ ok: true });
    const h = strip();
    fireEvent.click(await screen.findByRole("button", { name: "automatic order" }));
    await screen.findByText("Back to the order the names give.");
    expect(resetSeriesOrderAction).toHaveBeenCalledExactlyOnceWith(20);
    expect(h.onChange).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "automatic order" })).toBeNull();
  });

  it("puts a title on its own into the series of the title picked", async () => {
    vi.mocked(getSeriesAction).mockResolvedValueOnce(series([])).mockResolvedValueOnce(series([...PARTS, ALONE]));
    vi.mocked(joinSeriesAction).mockResolvedValue({ ok: true });
    const h = strip(ALONE);
    fireEvent.click(await screen.findByRole("button", { name: "add to a series…" }));
    expect(screen.getByText("Type a name, an artist or an id.")).toBeTruthy();
    await searchFor("kaze", [part(30, "Kaze no Oka 3", 0, { size: 3 }), ALONE]);
    expect(queryTitlesAction).toHaveBeenCalledWith(expect.objectContaining({ search: "kaze", groupSeries: false }));
    // The title itself is not offered.
    const found = screen.getAllByRole("listitem");
    expect(found).toHaveLength(1);
    expect(found[0].textContent).toContain("in a series of 3");
    fireEvent.click(screen.getByRole("button", { name: /#30/ }));
    expect(screen.getByText("Add this title to the series of “Kaze no Oka 3” (3 parts)?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await screen.findByRole("region", { name: "Series of 4 parts" });
    expect(joinSeriesAction).toHaveBeenCalledExactlyOnceWith(40, 30);
    expect(h.onChange).toHaveBeenCalledOnce();
    expect(screen.getByText("Added this title to the series of “Kaze no Oka 3”.")).toBeTruthy();
  });

  it("makes a series of two titles on their own", async () => {
    const other = part(60, "Hoshi no Michi");
    vi.mocked(getSeriesAction).mockResolvedValueOnce(series([])).mockResolvedValueOnce(series([other, ALONE]));
    vi.mocked(joinSeriesAction).mockResolvedValue({ ok: true });
    const h = strip(ALONE);
    fireEvent.click(await screen.findByRole("button", { name: "add to a series…" }));
    await searchFor("hoshi", [other]);
    fireEvent.click(screen.getByRole("button", { name: /#60/ }));
    expect(screen.getByText("Make this title and “Hoshi no Michi” one series?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await screen.findByRole("region", { name: "Series of 2 parts" });
    expect(joinSeriesAction).toHaveBeenCalledExactlyOnceWith(40, 60);
    expect(h.onChange).toHaveBeenCalledOnce();
    expect(screen.getByText("This title and “Hoshi no Michi” are one series: the gallery shows them as one card.")).toBeTruthy();
  });

  it("adds the title picked to this series, and will not offer its own parts", async () => {
    vi.mocked(getSeriesAction).mockResolvedValueOnce(series(PARTS)).mockResolvedValueOnce(series([...PARTS, ALONE]));
    vi.mocked(joinSeriesAction).mockResolvedValue({ ok: true });
    strip();
    fireEvent.click(await screen.findByRole("button", { name: "add a title…" }));
    await searchFor("niwa", [ALONE, PARTS[0]]);
    expect((screen.getByRole("button", { name: /#10/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /#10/ }).textContent).toContain("already in this series");
    fireEvent.click(screen.getByRole("button", { name: /#40/ }));
    expect(screen.getByText("Add “Tsuki no Niwa” to this series?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await screen.findByText("Added “Tsuki no Niwa” to this series.");
    expect(joinSeriesAction).toHaveBeenCalledExactlyOnceWith(40, 20);
  });

  it("says when the title picked leaves another series, and closes the search on Escape", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(series(PARTS));
    strip();
    fireEvent.click(await screen.findByRole("button", { name: "add a title…" }));
    await searchFor("hoshi", [part(50, "Hoshi no Michi", 0, { size: 2 })]);
    fireEvent.click(screen.getByRole("button", { name: /#50/ }));
    expect(screen.getByText("Add “Hoshi no Michi” to this series? It leaves its series of 2.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "back" }));
    const box = screen.getByRole("textbox");
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    box.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(joinSeriesAction).not.toHaveBeenCalled();
  });

  it("reports a refused join where the details show failures", async () => {
    vi.mocked(getSeriesAction).mockResolvedValue(series([]));
    vi.mocked(joinSeriesAction).mockResolvedValue({ error: "These titles are already one series." });
    const h = strip(ALONE);
    fireEvent.click(await screen.findByRole("button", { name: "add to a series…" }));
    await searchFor("kaze", [part(30, "Kaze no Oka 3")]);
    fireEvent.click(screen.getByRole("button", { name: /#30/ }));
    expect(screen.getByText("Make this title and “Kaze no Oka 3” one series?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await waitFor(() => expect(h.onError).toHaveBeenCalledWith("These titles are already one series."));
    expect(h.onChange).not.toHaveBeenCalled();
  });
});
