// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GalleryCard, cardTags, seriesBadge } from "./Gallery";
import type { Item } from "../lib/data";

afterEach(cleanup);

const ITEM: Item = {
  hashtag: 4242, source: "some-gallery.net", sourceId: "4242", url: "https://some-gallery.net/g/4242/",
  titleName: "a synthetic title", alterName: "", imageLink: "", pages: 24,
  uploadedAt: 300, addedAt: 40, readCount: 0, lastReadAt: null,
  tags: ["full color", "stockings", "sole female", "big breasts", "glasses"],
  artists: ["quill hoza"], groups: [], parodies: [], characters: [],
};

function card(props: Partial<Parameters<typeof GalleryCard>[0]> = {}) {
  const handlers = { onOpen: vi.fn(), onTagClick: vi.fn(), onArtistClick: vi.fn() };
  render(<GalleryCard item={ITEM} density="comfortable" {...handlers} {...props} />);
  return handlers;
}

describe("cardTags", () => {
  it("puts the tags the query is about first", () => {
    expect(cardTags(ITEM.tags, undefined, 4)).toEqual(["full color", "stockings", "sole female", "big breasts"]);
    expect(cardTags(ITEM.tags, new Set(["glasses"]), 4)).toEqual(["glasses", "full color", "stockings", "sole female"]);
    expect(cardTags(ITEM.tags, new Set(["glasses", "nothing here"]), 2)).toEqual(["glasses", "full color"]);
  });
});

describe("GalleryCard", () => {
  it("filters by the artist without opening the title", () => {
    const h = card();
    fireEvent.click(screen.getByRole("button", { name: "quill hoza" }));
    expect(h.onArtistClick).toHaveBeenCalledExactlyOnceWith("quill hoza");
    expect(h.onOpen).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "a synthetic title" }));
    expect(h.onOpen).toHaveBeenCalledExactlyOnceWith(ITEM);
  });

  it("shows a selected tag first, lit, and pressing it reports that tag", () => {
    const h = card({ activeTags: new Set(["glasses"]) });
    const toolbar = screen.getByRole("toolbar");
    const tags = [...toolbar.querySelectorAll("button[aria-pressed]")];
    expect(tags.map((b) => b.textContent)).toEqual(["glasses", "full color", "stockings", "sole female"]);
    expect(tags.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
    fireEvent.click(tags[0]);
    expect(h.onTagClick).toHaveBeenCalledExactlyOnceWith("glasses");
  });

  it("is two Tab stops: the title, and one for the artist and tags together", () => {
    card();
    const tabbable = [...document.querySelectorAll<HTMLElement>("button")].filter((b) => b.tabIndex >= 0);
    expect(tabbable.map((b) => b.textContent)).toEqual(["a synthetic title", "quill hoza"]);

    const artist = screen.getByRole("button", { name: "quill hoza" });
    artist.focus();
    fireEvent.keyDown(artist, { key: "ArrowRight" });
    expect(document.activeElement?.textContent).toBe("full color");
  });

  it("has no filter row for a title with neither artist nor tags", () => {
    card({ item: { ...ITEM, artists: [], tags: [] } });
    expect(screen.queryByRole("toolbar")).toBeNull();
  });
});

describe("series on a card", () => {
  it("says how many parts a folded series has, and how many matched", () => {
    expect(seriesBadge({ size: 3, matching: 3 })).toBe("series · 3");
    expect(seriesBadge({ size: 3, matching: 2 })).toBe("2 of 3");
    expect(seriesBadge({ size: 3 })).toBe("series · 3");
  });

  it("marks a folded series and opens the part it shows", () => {
    const folded = { ...ITEM, series: { size: 4, matching: 2 } };
    const h = card({ item: folded });
    expect(screen.getByText("2 of 4")).toBeTruthy();
    expect(screen.getByText(/2 of the 4 parts of this series match/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "a synthetic title" }));
    expect(h.onOpen).toHaveBeenCalledExactlyOnceWith(folded);
  });

  it("has no series badge on a title of its own", () => {
    card();
    expect(screen.queryByText(/series/)).toBeNull();
  });
});
