// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Notice } from "./Notice";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Notice", () => {
  it("keeps an error until it is dismissed", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<Notice notice={{ tone: "error", text: "Could not delete it.", id: 1 }} onDismiss={onDismiss} />);
    expect(screen.getByRole("alert").textContent).toContain("Could not delete it.");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("lets information go after a few seconds", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<Notice notice={{ tone: "info", text: "Added.", id: 1 }} onDismiss={onDismiss} />);
    expect(screen.getByRole("status").textContent).toContain("Added.");
    act(() => { vi.advanceTimersByTime(6000); });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("stays mounted as an empty live region, so a later message is announced", () => {
    const { rerender } = render(<Notice notice={null} onDismiss={vi.fn()} />);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    rerender(<Notice notice={{ tone: "info", text: "Done.", id: 2 }} onDismiss={vi.fn()} />);
    expect(screen.getByRole("status")).toBe(region);
  });
});
