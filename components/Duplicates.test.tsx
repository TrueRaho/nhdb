// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/app/actions", () => ({
  mergeDuplicatesAction: vi.fn(), markDistinctAction: vi.fn(), confirmSeriesAction: vi.fn(), rejectSeriesAction: vi.fn(),
}));
import { confirmSeriesAction, markDistinctAction, mergeDuplicatesAction, rejectSeriesAction } from "@/app/actions";
import { Duplicates, groupNotes } from "./Duplicates";
import type { Item } from "@/lib/data";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const item = (hashtag: number, over: Partial<Item> = {}): Item => ({
  hashtag, source: "nhentai", sourceId: String(hashtag), url: `https://nhentai.net/g/${hashtag}/`,
  titleName: "Tsuki no Niwa", alterName: "", imageLink: "", pages: 30, tags: [], artists: ["kumo"], groups: [],
  characters: [], parodies: [], uploadedAt: 10, addedAt: 40, readCount: 0, lastReadAt: null,
  fullTitle: "[kumo] Tsuki no Niwa", ...over,
});

const ORIGINAL = item(160000, { alterName: "Garden", readCount: 1 });
const TRANSLATION = item(170000, { fullTitle: "[kumo] Tsuki no Niwa | The Moonlit Garden [English]" });
const OTHER = [item(180000, { titleName: "Hoshi no Niwa" }), item(190000, { titleName: "Hoshi no Niwa" })];

describe("Duplicates", () => {
  it("keeps one copy after asking, and drops the group from the page", async () => {
    vi.mocked(mergeDuplicatesAction).mockResolvedValue({ deleted: [170000] });
    render(<Duplicates initialGroups={[[ORIGINAL, TRANSLATION], OTHER]} />);
    const group = screen.getByRole("region", { name: /#160000, #170000/ });
    fireEvent.click(within(group).getAllByRole("button", { name: "keep this one…" })[0]);
    expect(within(group).getByText("Delete the other title and keep this one?")).toBeTruthy();
    expect(mergeDuplicatesAction).not.toHaveBeenCalled();

    fireEvent.click(within(group).getByRole("button", { name: "keep this one" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Kept #160000; deleted #170000."));
    expect(mergeDuplicatesAction).toHaveBeenCalledExactlyOnceWith(160000, [170000]);
    expect(screen.queryByRole("region", { name: /#160000/ })).toBeNull();
    expect(screen.getByRole("region", { name: /#180000/ })).toBeTruthy();
  });

  it("marks a group as different works", async () => {
    vi.mocked(markDistinctAction).mockResolvedValue({ ok: true });
    render(<Duplicates initialGroups={[OTHER]} />);
    fireEvent.click(screen.getByRole("button", { name: "different works" }));
    await waitFor(() => expect(screen.getByText("No duplicates found.")).toBeTruthy());
    expect(markDistinctAction).toHaveBeenCalledExactlyOnceWith([180000, 190000]);
  });

  it("shows a refusal and keeps the group", async () => {
    vi.mocked(mergeDuplicatesAction).mockResolvedValue({ error: "Reload the page." });
    render(<Duplicates initialGroups={[[ORIGINAL, TRANSLATION]]} />);
    fireEvent.click(screen.getAllByRole("button", { name: "keep this one…" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "keep this one" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Reload the page."));
    expect(screen.getByRole("region", { name: /#160000/ })).toBeTruthy();
  });

  it("shows what tells the copies apart", () => {
    render(<Duplicates initialGroups={[[ORIGINAL, TRANSLATION]]} />);
    // The custom name over the site's (the procedural cover prints a name too);
    // the English half the translation adds.
    const original = screen.getByText("#160000").closest("li")!;
    expect(within(original).getAllByText("Garden").length).toBeGreaterThan(0);
    expect(within(original).queryByText("Tsuki no Niwa", { selector: ".font-display" })).toBeNull();
    expect(screen.getByText("[kumo] … | The Moonlit Garden [English]")).toBeTruthy();
    expect(screen.getByText(/read once/)).toBeTruthy();
  });
});

describe("groupNotes", () => {
  it("flags a chapter or preview, different custom names and missing full titles", () => {
    expect(groupNotes([ORIGINAL, TRANSLATION])).toEqual([]);
    expect(groupNotes([item(1, { pages: 124 }), item(2, { pages: 14 })])[0]).toMatch(/single chapter or a preview/);
    expect(groupNotes([item(1, { alterName: "a" }), item(2, { alterName: "b" })])).toEqual(["You gave them different custom names."]);
    expect(groupNotes([item(1, { fullTitle: "" }), item(2)])[0]).toMatch(/no full title on record/);
  });
});

describe("Duplicates: possible series", () => {
  const ARC = [
    item(10, { titleName: "Kaze no Oka", series: { size: 2 } }),
    item(20, { titleName: "Kaze no Oka 2", series: { size: 2 } }),
    item(30, { titleName: "Kaze no Oka Shuugakuryokou Hen" }),
  ];
  const PAIR = [item(40, { titleName: "Hoshi no Michi de Aou" }), item(50, { titleName: "Hoshi no Michi de Wakareru" })];

  it("asks about each suggestion, saying which titles are already in a series", () => {
    render(<Duplicates initialGroups={[]} initialSuggestions={[ARC, PAIR]} />);
    const arc = screen.getByRole("region", { name: "Possibly one series: #10, #20, #30" });
    expect(within(arc).getAllByText(/already in a series of 2/)).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Possibly one series: #40, #50" })).toBeTruthy();
  });

  it("joins a suggestion into one series, and drops another, each from the page", async () => {
    vi.mocked(confirmSeriesAction).mockResolvedValue({ ok: true });
    vi.mocked(rejectSeriesAction).mockResolvedValue({ ok: true });
    render(<Duplicates initialGroups={[]} initialSuggestions={[ARC, PAIR]} />);
    const arc = screen.getByRole("region", { name: /#10, #20, #30/ });
    fireEvent.click(within(arc).getByRole("button", { name: "one series" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(
      "#10, #20, #30 are one series: the gallery shows them as one card.",
    ));
    expect(confirmSeriesAction).toHaveBeenCalledExactlyOnceWith([10, 20, 30]);
    expect(screen.queryByRole("region", { name: /#10, #20, #30/ })).toBeNull();

    const pair = screen.getByRole("region", { name: /#40, #50/ });
    fireEvent.click(within(pair).getByRole("button", { name: "not a series" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("#40, #50 are not suggested as one series again."));
    expect(rejectSeriesAction).toHaveBeenCalledExactlyOnceWith([40, 50]);
    expect(screen.getByText("Nothing to ask about.")).toBeTruthy();
  });

  it("keeps a suggestion the server refused, with its reason", async () => {
    vi.mocked(confirmSeriesAction).mockResolvedValue({ error: "These titles are no longer suggested as one series. Reload the page." });
    render(<Duplicates initialGroups={[]} initialSuggestions={[PAIR]} />);
    fireEvent.click(screen.getByRole("button", { name: "one series" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Reload the page/));
    expect(screen.getByRole("region", { name: /#40, #50/ })).toBeTruthy();
  });
});
