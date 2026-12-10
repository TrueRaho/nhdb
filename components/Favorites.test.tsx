// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FavoriteView } from "@/lib/favorite";

const { add, remove } = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn() }));
vi.mock("@/app/favorites/actions", () => ({ addFavoriteLinkAction: add, removeFavoriteAction: remove }));
import { Favorites } from "./Favorites";

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const QUILL: FavoriteView = {
  kind: "artists", name: "quill hoza", titles: 3,
  links: [
    { site: "some-gallery.net", url: "https://some-gallery.net/artist/quill-hoza/" },
    { site: "another-gallery.org", url: "https://another-gallery.org/tag/artist:quill+hoza" },
  ],
};
const GLASSES: FavoriteView = { kind: "tags", name: "glasses", titles: 0, links: [] };

const linkInput = () => screen.getByLabelText("Link to its page") as HTMLInputElement;
const addButton = () => screen.getByRole("button", { name: "Add" });

describe("Favorites", () => {
  it("lists favourites by kind, with their pages and their titles in the collection", () => {
    render(<Favorites initialFavorites={[GLASSES, QUILL]} />);
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Artists1", "Tags1"]);

    const onSite = screen.getByRole("link", { name: "quill hoza on another-gallery.org" });
    expect(onSite.getAttribute("href")).toBe("https://another-gallery.org/tag/artist:quill+hoza");
    expect(onSite.getAttribute("target")).toBe("_blank");
    expect(onSite.getAttribute("rel")).toContain("noopener");

    expect(screen.getByRole("link", { name: "3 titles in your collection" }).getAttribute("href"))
      .toBe("/?filter=artists%3Aquill%20hoza");
    expect(screen.getByText("not in your collection")).toBeTruthy();
  });

  it("says so when there are none", () => {
    render(<Favorites initialFavorites={[]} />);
    expect(screen.getByText("No favorites yet.")).toBeTruthy();
  });

  it("adds from a pasted link and shows the list the server returns", async () => {
    add.mockResolvedValueOnce({ ok: true, favorites: [QUILL] });
    render(<Favorites initialFavorites={[]} />);
    expect(addButton().hasAttribute("disabled") || addButton().getAttribute("aria-disabled") === "true").toBe(true);

    fireEvent.change(linkInput(), { target: { value: "https://some-gallery.net/artist/quill-hoza/" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "artists" } });
    fireEvent.click(addButton());

    await waitFor(() => expect(screen.getByText("quill hoza")).toBeTruthy());
    expect(add).toHaveBeenCalledExactlyOnceWith({
      url: "https://some-gallery.net/artist/quill-hoza/", kind: "artists", name: "",
    });
    expect(linkInput().value).toBe("");
    expect((screen.getByLabelText("Kind") as HTMLSelectElement).value).toBe("auto");
    expect(screen.getByRole("status").textContent).toBe("Added.");
  });

  it("keeps what was typed and shows why when a link is refused", async () => {
    add.mockResolvedValueOnce({ ok: false, error: "Could not read a name from this link. Type it." });
    render(<Favorites initialFavorites={[]} />);
    fireEvent.change(linkInput(), { target: { value: "https://some-gallery.net/artist/48213/" } });
    fireEvent.click(addButton());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Type it."));
    expect(linkInput().value).toBe("https://some-gallery.net/artist/48213/");
  });

  it("removes one with its star", async () => {
    remove.mockResolvedValueOnce({ ok: true, favorites: [GLASSES] });
    render(<Favorites initialFavorites={[QUILL, GLASSES]} />);
    const row = screen.getByText("quill hoza").closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Remove quill hoza from favorites" }));
    await waitFor(() => expect(screen.queryByText("quill hoza")).toBeNull());
    expect(remove).toHaveBeenCalledExactlyOnceWith("artists", "quill hoza");
    expect(screen.getByText("glasses")).toBeTruthy();
  });

  it("reports a server it cannot reach", async () => {
    remove.mockRejectedValueOnce(new Error("offline"));
    render(<Favorites initialFavorites={[QUILL]} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove quill hoza from favorites" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Could not reach the server"));
    expect(screen.getByText("quill hoza")).toBeTruthy();
  });
});
