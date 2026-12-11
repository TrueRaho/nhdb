import { describe, expect, it } from "vitest";
import { fullTitleExtras } from "./full-title";

describe("fullTitleExtras", () => {
  it("writes the display name as … and keeps what surrounds it", () => {
    expect(fullTitleExtras(
      "(C106) [Quill Dsng (Quill Mtd)] Some Long Title / A Translation (Quill Prdy) [English] {Quill Scans}",
      "Some Long Title / A Translation",
    )).toBe("(C106) [Quill Dsng (Quill Mtd)] … (Quill Prdy) [English] {Quill Scans}");
  });

  it("matches the name whatever its case and spacing", () => {
    expect(fullTitleExtras("[Quill Rycm]  some   title (COMIC ExE 53)", "Some Title")).toBe("[Quill Rycm] … (COMIC ExE 53)");
  });

  it("reads the name literally, not as a pattern", () => {
    expect(fullTitleExtras("[Quill Kwr] Why? (Really) [English]", "Why? (Really)")).toBe("[Quill Kwr] … [English]");
  });

  it("keeps the whole full title when the name is not in it", () => {
    expect(fullTitleExtras("[Quill Kwr] 別の題名 [Chinese]", "Another Name")).toBe("[Quill Kwr] 別の題名 [Chinese]");
  });

  it("is empty when there is no full title or it adds nothing", () => {
    expect(fullTitleExtras(undefined, "Title")).toBe("");
    expect(fullTitleExtras("", "Title")).toBe("");
    expect(fullTitleExtras("  Title ", "Title")).toBe("");
  });
});
