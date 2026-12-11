import { describe, expect, it } from "vitest";
import { describeRefresh } from "./item-diff";
import { ORIGINAL_PARODY, isOriginalParody, parodyLabel, type Item } from "./data";

const ITEM: Item = {
  hashtag: 4242, source: "some-gallery.net", sourceId: "4242", url: "https://some-gallery.net/g/4242/",
  titleName: "a synthetic title", alterName: "", imageLink: "https://cdn.some-gallery.net/4242/cover.jpg", pages: 24,
  uploadedAt: null, addedAt: 40, readCount: 2, lastReadAt: 3,
  tags: ["glasses", "full color"], artists: ["quill hoza"], groups: [], parodies: [], characters: [],
};

describe("describeRefresh", () => {
  it("says nothing when the site had nothing new", () => {
    expect(describeRefresh(ITEM, { ...ITEM })).toBe("");
    // Reading stats are the collection's, not the site's.
    expect(describeRefresh(ITEM, { ...ITEM, readCount: 9, addedAt: 41 })).toBe("");
  });

  it("names what changed, counting additions and removals per kind", () => {
    const after: Item = {
      ...ITEM,
      tags: ["glasses", "sole female", "stockings"],
      artists: ["quill hoza", "second pen"],
      pages: 26,
      imageLink: "https://cdn.some-gallery.net/4242/cover-2.jpg",
      uploadedAt: 12,
    };
    expect(describeRefresh(ITEM, after)).toBe(
      "2 tags added · 1 tag removed · 1 artist added · 24 → 26 pages · new cover · upload date found",
    );
  });

  it("notices a renamed title, and a full title read for the first time", () => {
    expect(describeRefresh(ITEM, { ...ITEM, titleName: "a corrected title" })).toBe("new title");
    expect(describeRefresh(ITEM, { ...ITEM, fullTitle: "[quill hoza] a synthetic title (COMIC ExE 53)" })).toBe("full title found");
    expect(describeRefresh({ ...ITEM, fullTitle: "[a] t" }, { ...ITEM, fullTitle: "[a] t (COMIC ExE 53)" })).toBe("new full title");
  });
});

describe("the original parody", () => {
  it("reads as not a parody, and only that name does", () => {
    expect(isOriginalParody(ORIGINAL_PARODY)).toBe(true);
    expect(parodyLabel("original")).toBe("original · not a parody");
    expect(parodyLabel("some show")).toBe("some show");
    expect(isOriginalParody("original sin")).toBe(false);
  });
});
