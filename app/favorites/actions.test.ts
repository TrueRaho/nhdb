import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../../lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("next/cache", () => ({ updateTag: vi.fn() }));
vi.mock("../../lib/favorites", () => ({
  FavoriteError: class FavoriteError extends Error { name = "ValidationError"; },
  listFavorites: vi.fn(),
  removeFavorite: vi.fn(),
  saveFavoriteFromLink: vi.fn(),
  starFavorite: vi.fn(),
}));
import { updateTag } from "next/cache";
import { requireUserId } from "../../lib/session";
import { FavoriteError, listFavorites, removeFavorite, saveFavoriteFromLink, starFavorite } from "../../lib/favorites";
import { favoritesTag } from "../../lib/cache-tags";
import { addFavoriteLinkAction, removeFavoriteAction, setFavoriteAction } from "./actions";

const LIST = [{ kind: "tags" as const, name: "glasses", links: [], titles: 2 }];

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue("user-a");
  vi.mocked(listFavorites).mockResolvedValue(LIST);
  vi.mocked(saveFavoriteFromLink).mockResolvedValue({ kind: "tags", name: "glasses" });
});

describe("favorite actions", () => {
  it("act for the session's user and bust only that user's favourites", async () => {
    expect(await setFavoriteAction("artists", "Quill Hoza", true)).toEqual({ ok: true, on: true });
    expect(starFavorite).toHaveBeenCalledExactlyOnceWith("user-a", "artists", "Quill Hoza");
    expect(await setFavoriteAction("artists", "quill hoza", false)).toEqual({ ok: true, on: false });
    expect(removeFavorite).toHaveBeenCalledExactlyOnceWith("user-a", "artists", "quill hoza");

    const link = { url: "https://some-gallery.net/tag/glasses/", kind: "auto" as const, name: "" };
    expect(await addFavoriteLinkAction(link)).toEqual({ ok: true, favorites: LIST });
    expect(saveFavoriteFromLink).toHaveBeenCalledExactlyOnceWith("user-a", link);
    expect(await removeFavoriteAction("tags", "glasses")).toEqual({ ok: true, favorites: LIST });

    expect(vi.mocked(updateTag).mock.calls).toEqual(Array(4).fill([favoritesTag("user-a")]));
  });

  it("refuse a signed-out call before touching anything", async () => {
    vi.mocked(requireUserId).mockRejectedValue(new Error("Unauthorized"));
    await expect(setFavoriteAction("tags", "glasses", true)).rejects.toThrow("Unauthorized");
    await expect(addFavoriteLinkAction({ url: "https://some-gallery.net/tag/glasses/", kind: "auto", name: "" }))
      .rejects.toThrow("Unauthorized");
    expect(starFavorite).not.toHaveBeenCalled();
    expect(saveFavoriteFromLink).not.toHaveBeenCalled();
  });

  it("refuse malformed input from a direct call", async () => {
    const bad = [
      () => setFavoriteAction("languages" as never, "english", true),
      () => setFavoriteAction("tags", 42 as never, true),
      () => setFavoriteAction("tags", "glasses", "yes" as never),
      () => setFavoriteAction("tags", "x".repeat(5000), true),
      () => addFavoriteLinkAction(null as never),
      () => addFavoriteLinkAction({ url: 1, kind: "auto", name: "" } as never),
      () => addFavoriteLinkAction({ url: "https://some-gallery.net/", kind: "languages", name: "" } as never),
      () => addFavoriteLinkAction({ url: `https://some-gallery.net/${"a".repeat(10_000)}`, kind: "auto", name: "" }),
      () => removeFavoriteAction("tags", { name: "glasses" } as never),
    ];
    for (const call of bad) expect(await call()).toEqual({ ok: false, error: "Invalid request" });
    expect(starFavorite).not.toHaveBeenCalled();
    expect(removeFavorite).not.toHaveBeenCalled();
    expect(saveFavoriteFromLink).not.toHaveBeenCalled();
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("return our reasons as data and hide anything else", async () => {
    vi.mocked(saveFavoriteFromLink).mockRejectedValueOnce(new FavoriteError("Could not read a name from this link. Type it."));
    expect(await addFavoriteLinkAction({ url: "https://some-gallery.net/artist/48213/", kind: "auto", name: "" }))
      .toEqual({ ok: false, error: "Could not read a name from this link. Type it." });

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(starFavorite).mockRejectedValueOnce(new Error("connection reset by db-host-1"));
    expect(await setFavoriteAction("tags", "glasses", true)).toEqual({ ok: false, error: "Could not save. Try again." });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    expect(updateTag).not.toHaveBeenCalled();
  });
});
