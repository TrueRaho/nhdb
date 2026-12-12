// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../app/actions", () => ({
  getSimilarAction: vi.fn(async () => []),
  getTitleAction: vi.fn(async () => null),
  getSeriesAction: vi.fn(async () => ({ parts: [], customOrder: false })),
  leaveSeriesAction: vi.fn(async () => ({ ok: true })),
  joinSeriesAction: vi.fn(async () => ({ ok: true })),
  moveSeriesPartAction: vi.fn(async () => ({ ok: true })),
  resetSeriesOrderAction: vi.fn(async () => ({ ok: true })),
  queryTitlesAction: vi.fn(async () => ({ items: [], total: 0 })),
}));
vi.mock("./GhostTags", () => ({ GhostTagChips: () => null }));
import { DetailModal } from "./DetailModal";
import { getSimilarAction, getTitleAction } from "../app/actions";
import { favoriteKey } from "../lib/favorite";
import type { Item } from "../lib/data";

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const ITEM: Item = {
  hashtag: 4242, source: "some-gallery.net", sourceId: "4242", url: "https://some-gallery.net/g/4242/",
  titleName: "a synthetic title", alterName: "", imageLink: "", pages: 24,
  uploadedAt: 300, addedAt: 40, readCount: 0, lastReadAt: null,
  tags: ["glasses", "full color"], artists: ["quill hoza"], groups: [], parodies: [], characters: [],
};

function open(props: Partial<Parameters<typeof DetailModal>[0]> = {}) {
  const handlers = {
    onClose: vi.fn(), onTagClick: vi.fn(), onDelete: vi.fn(), onRead: vi.fn(), onOpen: vi.fn(),
    onAlterName: vi.fn(), onRefresh: vi.fn(async (): Promise<Item | null> => null), onFavorite: vi.fn(),
  };
  render(<DetailModal item={ITEM} embedded {...handlers} {...props} />);
  return handlers;
}

describe("DetailModal chips", () => {
  it("filters by a name and stars it separately", () => {
    const h = open({ favorites: new Set([favoriteKey("tags", "glasses")]) });

    fireEvent.click(screen.getByRole("button", { name: "quill hoza" }));
    expect(h.onTagClick).toHaveBeenCalledExactlyOnceWith("artists", "quill hoza");
    expect(h.onFavorite).not.toHaveBeenCalled();

    const quill = screen.getByRole("button", { name: "Favorite quill hoza" });
    expect(quill.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(quill);
    expect(h.onFavorite).toHaveBeenLastCalledWith("artists", "quill hoza", true);

    const glasses = screen.getByRole("button", { name: "Favorite glasses" });
    expect(glasses.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(glasses);
    expect(h.onFavorite).toHaveBeenLastCalledWith("tags", "glasses", false);
  });

  it("shows no stars where favourites are not offered", () => {
    open({ onFavorite: undefined });
    expect(screen.getByRole("button", { name: "glasses" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Favorite / })).toBeNull();
  });
});

describe("DetailModal delete", () => {
  it("asks once more before deleting, and Keep backs out", () => {
    const h = open();
    fireEvent.click(screen.getByRole("button", { name: "Delete title" }));
    expect(h.onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: /Delete this title\?/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(h.onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete title" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(h.onDelete).toHaveBeenCalledOnce();
  });

  it("says how often a title was read in words", () => {
    open();
    expect(screen.getByText("unread")).toBeTruthy();
    cleanup();
    open({ item: { ...ITEM, readCount: 3 } });
    expect(screen.getByText("read 3 times")).toBeTruthy();
  });
});

describe("DetailModal as a phone sheet", () => {
  it("is a labelled modal dialog that Esc closes, except while a name is edited", () => {
    const onClose = vi.fn();
    render(
      <DetailModal
        item={ITEM} onClose={onClose} onTagClick={vi.fn()} onDelete={vi.fn()} onRead={vi.fn()} onOpen={vi.fn()}
        onAlterName={vi.fn()} onRefresh={vi.fn(async () => null)}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "a synthetic title" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /custom name/i }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Custom name" }), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("DetailModal full title", () => {
  const fullTitle = "[quill hoza] a synthetic title (COMIC ExE 53) [English]";

  it("prints what the whole title adds under the name, without repeating it", () => {
    open({ item: { ...ITEM, fullTitle } });
    expect(screen.getByText("[quill hoza] … (COMIC ExE 53) [English]")).toBeTruthy();
  });

  it("prints the site's whole title under a custom name, and the name once", () => {
    open({ item: { ...ITEM, fullTitle, alterName: "my name" } });
    expect(screen.getByRole("heading", { name: "my name" })).toBeTruthy();
    expect(screen.getByText(fullTitle)).toBeTruthy();
    // The heading carries the name; the button no longer repeats it.
    expect(screen.getByRole("button", { name: /edit custom name/ }).textContent).not.toContain("my name");
  });

  it("prints the site's name under a custom name when there is no full title", () => {
    open({ item: { ...ITEM, alterName: "my name" } });
    expect(screen.getByText("a synthetic title")).toBeTruthy();
  });
});

describe("DetailModal original works", () => {
  it("shows the original parody as a property of the work, not as a parody", () => {
    const h = open({ item: { ...ITEM, parodies: ["original", "some show"] } });
    expect(screen.queryByRole("button", { name: "original" })).toBeNull();
    expect(screen.getByRole("button", { name: "some show" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Favorite original" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /original work/ }));
    expect(h.onTagClick).toHaveBeenCalledExactlyOnceWith("parodies", "original");
  });

  it("drops the parodies row when original was the only one", () => {
    open({ item: { ...ITEM, parodies: ["original"] } });
    expect(screen.queryByText("parodies")).toBeNull();
    expect(screen.getByRole("button", { name: /original work/ })).toBeTruthy();
  });
});

describe("DetailModal status line", () => {
  it("says what a refresh changed, or that nothing did", async () => {
    const onRefresh = vi.fn(async () => ({ ...ITEM, tags: [...ITEM.tags, "sole female"], pages: 26 }));
    open({ onRefresh });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Update the details/ }));
    });
    expect(screen.getByText("updated · 1 tag added · 24 → 26 pages")).toBeTruthy();

    cleanup();
    open({ onRefresh: vi.fn(async () => ({ ...ITEM })) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Update the details/ }));
    });
    expect(screen.getByText("already up to date with some-gallery.net")).toBeTruthy();
  });

  it("shows why a refresh failed", async () => {
    open({ onRefresh: vi.fn(async () => { throw new Error("Scrape limit reached. Try again in a minute."); }) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Update the details/ }));
    });
    expect(screen.getByRole("alert").textContent).toContain("could not update: Scrape limit reached");
  });

  it("reports a favourite or a name the server refused", async () => {
    open({ onFavorite: vi.fn(() => Promise.reject(new Error("You can keep at most 1000 favourites."))) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Favorite glasses" }));
    });
    expect(screen.getByRole("alert").textContent).toContain("at most 1000 favourites");

    cleanup();
    open({ onAlterName: vi.fn(() => Promise.reject(new Error("Could not save the name. It is back to what it was."))) });
    fireEvent.click(screen.getByRole("button", { name: /custom name/i }));
    const field = screen.getByRole("textbox", { name: "Custom name" });
    fireEvent.change(field, { target: { value: "a new name" } });
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    expect(screen.getByRole("alert").textContent).toContain("Could not save the name");
  });

  it("reports a similar title that could not be opened", async () => {
    vi.mocked(getSimilarAction).mockResolvedValueOnce([
      { hashtag: 77, titleName: "a neighbour", alterName: "", imageLink: "", url: "https://some-gallery.net/g/77/", shared: 2, sharedTags: ["fox girl", "onsen"] },
    ] as Awaited<ReturnType<typeof getSimilarAction>>);
    vi.mocked(getTitleAction).mockRejectedValueOnce(new Error("socket closed"));
    const h = open();
    const neighbour = await screen.findByRole("button", { name: /a neighbour/ });
    // Why it is similar: the rarest of the tags the two share.
    expect(neighbour.textContent).toContain("fox girl · onsen");
    await act(async () => {
      fireEvent.click(neighbour);
    });
    expect(h.onOpen).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Could not open that title");
  });
});

describe("DetailModal keyboard", () => {
  it("makes each chip group one Tab stop that the arrows move through", () => {
    open({ item: { ...ITEM, tags: ["glasses", "full color", "sole female"] } });
    const toolbar = screen.getByRole("toolbar", { name: "tags" });
    const buttons = [...toolbar.querySelectorAll("button")];
    // name + star per tag
    expect(buttons).toHaveLength(6);
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1, -1, -1, -1]);

    buttons[0].focus();
    fireEvent.keyDown(buttons[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(buttons[1], { key: "End" });
    expect(document.activeElement).toBe(buttons[5]);
    expect(buttons[5].tabIndex).toBe(0);
    expect(buttons[0].tabIndex).toBe(-1);
    fireEvent.keyDown(buttons[5], { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[0]);
  });
});
