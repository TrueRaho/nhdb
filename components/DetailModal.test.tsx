// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../app/actions", () => ({
  getSimilarAction: vi.fn(async () => []),
  getTitleAction: vi.fn(async () => null),
}));
vi.mock("./GhostTags", () => ({ GhostTagChips: () => null }));
import { DetailModal } from "./DetailModal";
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
    onAlterName: vi.fn(), onRefresh: vi.fn(async () => {}), onFavorite: vi.fn(),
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
        onAlterName={vi.fn()} onRefresh={vi.fn(async () => {})}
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
