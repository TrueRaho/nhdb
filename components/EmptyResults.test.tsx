// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmptyResults } from "./EmptyResults";
import { resultCount } from "./Gallery";

afterEach(cleanup);

describe("EmptyResults", () => {
  it("walks a new account to a scraper host before adding titles", () => {
    const onAdd = vi.fn();
    render(<EmptyResults libraryEmpty hasScraperHost={false} onAdd={onAdd} onClear={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Your library is empty" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Set it up on your account page/ }).getAttribute("href")).toBe("/account");
    const add = screen.getByRole("button", { name: /Add titles/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
  });

  it("lets an account with a host add titles straight away", () => {
    const onAdd = vi.fn();
    render(<EmptyResults libraryEmpty hasScraperHost onAdd={onAdd} onClear={vi.fn()} />);
    expect(screen.queryByRole("link", { name: /account page/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Add titles/ }));
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it("offers a way back when only the search and filters are empty", () => {
    const onClear = vi.fn();
    render(<EmptyResults libraryEmpty={false} hasScraperHost onAdd={vi.fn()} onClear={onClear} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(onClear).toHaveBeenCalledOnce();
  });
});

describe("resultCount", () => {
  it("says how many results the widening added", () => {
    expect(resultCount(12, 40, undefined)).toBe("12 of 40 titles");
    expect(resultCount(12, 40, 12)).toBe("12 of 40 titles");
    expect(resultCount(15, 40, 12)).toBe("15 of 40 titles · 3 via related or inferred tags");
  });

  it("counts titles, and the cards they take when series fold", () => {
    expect(resultCount(30, 40, undefined, 34)).toBe("34 of 40 titles · 30 cards");
    expect(resultCount(34, 40, undefined, 34)).toBe("34 of 40 titles");
    // The widening is counted in titles too.
    expect(resultCount(30, 40, 31, 34)).toBe("34 of 40 titles · 30 cards · 3 via related or inferred tags");
  });
});
