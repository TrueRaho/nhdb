// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/app/account/actions", () => ({ saveApiKeyAction: save }));
import { ApiKeySettings } from "./ApiKeySettings";

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const keyInput = () => screen.getByLabelText("API key") as HTMLInputElement;
const saveButton = () => screen.getByRole("button", { name: "Save key" });

describe("ApiKeySettings", () => {
  it("links to where nhentai hands out keys", () => {
    render(<ApiKeySettings initialHasKey={false} secretStorageReady />);
    expect(screen.getByRole("link", { name: "nhentai account settings" }).getAttribute("href"))
      .toBe("https://nhentai.net/user/settings#apikeys");
  });

  it("saves a pasted key and then shows only that one is saved", async () => {
    save.mockResolvedValueOnce({ ok: true, hasKey: true });
    render(<ApiKeySettings initialHasKey={false} secretStorageReady />);
    expect(keyInput().type).toBe("password");
    fireEvent.change(keyInput(), { target: { value: "nh-key-0001" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.getByText("Key saved.")).toBeTruthy());
    expect(save).toHaveBeenCalledExactlyOnceWith("nh-key-0001");
    expect(screen.queryByLabelText("API key")).toBeNull();
    expect(screen.getByText(/saved · encrypted/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("nh-key-0001");
  });

  it("shows the server's reason when a key is refused", async () => {
    save.mockResolvedValueOnce({ ok: false, error: "That does not look like an API key" });
    render(<ApiKeySettings initialHasKey={false} secretStorageReady />);
    fireEvent.change(keyInput(), { target: { value: "two words" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("does not look like an API key"));
  });

  it("removes a saved key with an empty value", async () => {
    save.mockResolvedValueOnce({ ok: true, hasKey: false });
    render(<ApiKeySettings initialHasKey secretStorageReady />);
    fireEvent.click(screen.getByRole("button", { name: "Remove the nhentai API key" }));
    await waitFor(() => expect(screen.getByText("Key removed.")).toBeTruthy());
    expect(save).toHaveBeenCalledExactlyOnceWith("");
    expect(keyInput()).toBeTruthy();
  });

  it("replaces a saved key, or keeps it", () => {
    render(<ApiKeySettings initialHasKey secretStorageReady />);
    fireEvent.click(screen.getByRole("button", { name: "Replace the nhentai API key" }));
    expect(keyInput()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep saved" }));
    expect(screen.queryByLabelText("API key")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("explains, and saves nothing, without secret storage", () => {
    render(<ApiKeySettings initialHasKey={false} secretStorageReady={false} />);
    expect(screen.getByText(/SCRAPER_CRED_KEY/)).toBeTruthy();
    expect(keyInput().disabled).toBe(true);
    fireEvent.click(saveButton());
    expect(save).not.toHaveBeenCalled();
  });
});
