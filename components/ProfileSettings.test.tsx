// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateUser, changePassword, refresh } = vi.hoisted(() => ({ updateUser: vi.fn(), changePassword: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authClient: { updateUser, changePassword } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
import { AuthApiError } from "@neondatabase/auth/next";
import { ProfileSettings } from "./ProfileSettings";

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("ProfileSettings", () => {
  it("saves a changed name and refreshes what shows it", async () => {
    updateUser.mockResolvedValue({ data: { status: true } });
    render(<ProfileSettings initialName="Alice" />);
    const save = screen.getByRole("button", { name: "Save name" });
    expect(save.getAttribute("aria-disabled")).toBe("true"); // nothing changed yet
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "  Alicia " } });
    fireEvent.click(save);
    await screen.findByText("Name saved.");
    expect(updateUser).toHaveBeenCalledWith({ name: "Alicia" });
    expect(refresh).toHaveBeenCalled();
  });

  it("says when the current password is wrong", async () => {
    changePassword.mockRejectedValue(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"));
    render(<ProfileSettings initialName="Alice" />);
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "old-password" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await screen.findByText("The current password is wrong.");
    expect(changePassword).toHaveBeenCalledWith({ currentPassword: "old-password", newPassword: "new-password", revokeOtherSessions: true });
  });

  it("changes the password and clears the fields", async () => {
    changePassword.mockResolvedValue({ data: { token: "t" } });
    render(<ProfileSettings initialName="" />);
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "old-password" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new-password" } });
    fireEvent.click(screen.getByLabelText("Sign out on my other devices"));
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await screen.findByText("Password changed.");
    expect(changePassword).toHaveBeenCalledWith(expect.objectContaining({ revokeOtherSessions: false }));
    await waitFor(() => expect(screen.getByLabelText("Current password")).toHaveProperty("value", ""));
  });

  it("refuses a new password equal to the current one without asking the server", () => {
    render(<ProfileSettings initialName="" />);
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "same-password" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "same-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(screen.getByText("The new password is the same as the current one.")).toBeTruthy();
    expect(changePassword).not.toHaveBeenCalled();
  });
});

describe("profile forms", () => {
  it("post, so a submit before React owns them never puts a password in the URL", () => {
    const { container } = render(<ProfileSettings initialName="Alice" />);
    const forms = [...container.querySelectorAll("form")];
    expect(forms).toHaveLength(2);
    for (const form of forms) expect(form.getAttribute("method")).toBe("post");
  });
});
