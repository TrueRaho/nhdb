// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ScraperGuide } from "./ScraperGuide";

it("walks through both ways to run a host and links the full guide", () => {
  render(<ScraperGuide />);
  expect(screen.getByRole("heading", { name: "Set up a scraper host" })).toBeTruthy();
  expect(screen.getByText("pnpm scraper")).toBeTruthy();
  expect(screen.getByRole("link", { name: /Deploy to Render/ }).getAttribute("href"))
    .toBe("https://render.com/deploy?repo=https://github.com/TrueRaho/nhdb");
  expect(screen.getByRole("link", { name: /full guide, SCRAPER\.md/ }).getAttribute("href"))
    .toBe("https://github.com/TrueRaho/nhdb/blob/main/SCRAPER.md");
  for (const link of screen.getAllByRole("link", { name: /Account/ })) {
    expect(link.getAttribute("href")).toBe("/account");
  }
});
