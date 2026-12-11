// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { signIn, signUp, sendVerificationEmail, getSession, verifyEmailOtp, forgetPassword, resetPassword } = vi.hoisted(() => ({
  signIn: vi.fn(), signUp: vi.fn(), sendVerificationEmail: vi.fn(), getSession: vi.fn(), verifyEmailOtp: vi.fn(),
  forgetPassword: vi.fn(), resetPassword: vi.fn(),
}));
vi.mock("@/lib/auth/client", () => ({ authClient: {
  signIn: { email: signIn }, signUp: { email: signUp }, sendVerificationEmail, getSession,
  emailOtp: { verifyEmail: verifyEmailOtp, resetPassword }, forgetPassword: { emailOtp: forgetPassword },
} }));
vi.mock("@/components/SignOutButton", () => ({ SignOutButton: () => <button>Sign out</button> }));
import { AuthApiError } from "@neondatabase/auth/next";
import { AuthForm } from "./AuthForm";
import { forgetPendingEmail, PENDING_EMAIL_COOKIE, readPendingEmail } from "@/lib/auth/pending-email";

// The address carried to the verify screen; its cookie is scoped to /auth.
function pendingEmail() {
  const back = window.location.pathname;
  window.history.replaceState(null, "", "/auth/verify-email");
  const raw = document.cookie.split("; ").find((c) => c.startsWith(`${PENDING_EMAIL_COOKIE}=`))?.split("=")[1];
  window.history.replaceState(null, "", back);
  return readPendingEmail(raw);
}

afterEach(() => {
  cleanup();
  const back = window.location.pathname;
  window.history.replaceState(null, "", "/auth/verify-email");
  forgetPendingEmail();
  window.history.replaceState(null, "", back);
});
beforeEach(() => vi.clearAllMocks());

describe("auth forms", () => {
  // A form submitted before React owns it is a plain browser submit; with the
  // default GET the email and password land in the address bar, history and
  // server logs. POST keeps them in the body.
  it.each(["sign-in", "sign-up", "verify-email", "forgot-password"] as const)(
    "posts every %s form, so an early submit never puts it in the URL",
    (mode) => {
      const { container } = render(<AuthForm mode={mode} next="/" />);
      const forms = [...container.querySelectorAll("form")];
      expect(forms.length).toBeGreaterThan(0);
      for (const form of forms) expect(form.getAttribute("method")).toBe("post");
    },
  );

  it("tells a wrong password apart from an unreachable service", async () => {
    // What the SDK really does: it throws, with a normalized code.
    signIn.mockRejectedValueOnce(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<AuthForm mode="sign-in" next="/add/123" />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alice@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("Wrong email or password.");
    expect(signIn).toHaveBeenCalledWith({ email: "alice@example.test", password: "password123" });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("Could not reach the sign-in service. Please try again.");
  });

  it("still reads a failure the client resolves with instead of throwing", async () => {
    signIn.mockResolvedValue({ error: { status: 401, statusText: "Unauthorized", code: "INVALID_EMAIL_OR_PASSWORD", message: "x" } });
    render(<AuthForm mode="sign-in" next="/" />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alice@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("Wrong email or password.");
  });

  it("keeps email verification callbacks on the application origin", async () => {
    signUp.mockResolvedValue({ error: { status: 400, statusText: "Bad Request", message: "Try another email" } });
    render(<AuthForm mode="sign-up" next="//evil.example" />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alice" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alice@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await screen.findByText("Try another email");
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ name: "Alice", callbackURL: `${window.location.origin}/` }));
  });

  it("resends the code for a known address and allows retrying network failures", async () => {
    sendVerificationEmail.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ data: {} });
    render(<AuthForm mode="verify-email" next="/add/123" initialEmail="alice@example.test" />);
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await screen.findByText("Could not reach the sign-in service. Please try again.");
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await screen.findByText(/an email is on its way/);
    expect(sendVerificationEmail).toHaveBeenLastCalledWith({ email: "alice@example.test", callbackURL: `${window.location.origin}/add/123` });
  });

  it("leads with the code field when the address is known, and asks for it otherwise", () => {
    const { unmount } = render(<AuthForm mode="verify-email" next="/" initialEmail="alice@example.test" />);
    expect(screen.getByLabelText("Verification code")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send verification email" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use another email" }));
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "alice@example.test");
    expect(screen.getByRole("button", { name: "Send verification email" })).toBeTruthy();
    unmount();
    render(<AuthForm mode="verify-email" next="/" />);
    expect(screen.getByRole("button", { name: "Send verification email" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resend code" })).toBeNull();
  });

  it("pre-fills a known address without claiming a code was sent", () => {
    render(<AuthForm mode="verify-email" next="/" initialEmail="alice@example.test" codeSent={false} />);
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "alice@example.test");
    expect(screen.getByRole("button", { name: "Send verification email" })).toBeTruthy();
    expect(screen.queryByText(/Enter the code we emailed/)).toBeNull();
  });

  it("offers sign-out on the verify screen only when a session exists", () => {
    const { rerender } = render(<AuthForm mode="verify-email" next="/" />);
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(screen.getByRole("link", { name: /back to sign in/ })).toBeTruthy();
    rerender(<AuthForm mode="verify-email" next="/" signedIn />);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("keeps the return path in the mode tabs and marks the current one", () => {
    render(<AuthForm mode="sign-in" next="/add/177013" />);
    expect(screen.getByRole("link", { name: "Create account" }).getAttribute("href")).toBe("/auth/sign-up?next=%2Fadd%2F177013");
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("aria-current")).toBe("page");
  });

  it("sends an unverified sign-in and a fresh sign-up to verification", async () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, replace });
    try {
      signIn.mockRejectedValue(new AuthApiError("Email not confirmed", 403, "email_not_confirmed"));
      const { unmount } = render(<AuthForm mode="sign-in" next="/add/1" />);
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.test" } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/verify-email?next=%2Fadd%2F1"));
      // The verify screen gets the address without it going into the URL.
      expect(pendingEmail()).toBe("a@b.test");
      unmount();

      signUp.mockResolvedValue({ data: { user: { emailVerified: false } } });
      render(<AuthForm mode="sign-up" next="/account" />);
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "A" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@b.test" } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
      fireEvent.click(screen.getByRole("button", { name: "Create account" }));
      // Sign-up has sent a code, which the verify screen is told; the address stays out of the URL.
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/verify-email?next=%2Faccount&sent=1"));
      expect(pendingEmail()).toBe("new@b.test");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("switches between sign-in and sign-up in place, keeping the URL and title in step", () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    try {
      render(<AuthForm mode="sign-in" next="/add/1" />);
      const name = screen.getByLabelText("Name");
      expect(name.closest("[inert]")).not.toBeNull();
      expect(name.hasAttribute("required")).toBe(false);

      fireEvent.click(screen.getByRole("link", { name: "Create account" }));
      expect(replaceState).toHaveBeenLastCalledWith(null, "", "/auth/sign-up?next=%2Fadd%2F1");
      expect(document.title).toBe("Create account · nhdb");
      expect(screen.getByRole("link", { name: "Create account" }).getAttribute("aria-current")).toBe("page");
      expect(screen.getByLabelText("Name").closest("[inert]")).toBeNull();
      expect(screen.getByLabelText("Name").hasAttribute("required")).toBe(true);
      expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Start your library");

      // A modified click is left to the browser (open in a new tab): not
      // prevented by the form. The probe stops jsdom from navigating itself.
      let prevented: boolean | undefined;
      const probe = (e: Event) => { prevented = e.defaultPrevented; e.preventDefault(); };
      document.addEventListener("click", probe);
      fireEvent.click(screen.getByRole("link", { name: "Sign in" }), { metaKey: true });
      document.removeEventListener("click", probe);
      expect(prevented).toBe(false);
      expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy();
    } finally {
      replaceState.mockRestore();
    }
  });

  it("reveals the password on demand", () => {
    render(<AuthForm mode="sign-in" next="/" />);
    const toggle = screen.getByRole("button", { name: "Show password" });
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Password").getAttribute("type")).toBe("text");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  it("refreshes verification status without trusting the cached session", async () => {
    getSession.mockResolvedValue({ data: { user: { emailVerified: false } } });
    render(<AuthForm mode="verify-email" next="/" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue after verification" }));
    await waitFor(() => expect(getSession).toHaveBeenCalledWith({ query: { disableCookieCache: true } }));
    await screen.findByText("Your email is not verified yet. Enter the code or open the link from your verification email first.");
  });

  it("verifies a numeric code, then re-reads the session before continuing", async () => {
    verifyEmailOtp.mockResolvedValue({ data: { status: true } });
    getSession.mockResolvedValue({ data: { user: { emailVerified: true } } });
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, replace });
    try {
      render(<AuthForm mode="verify-email" next="/account" initialEmail="alice@example.test" />);
      fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: " 123456 " } });
      fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/account"));
      expect(verifyEmailOtp).toHaveBeenCalledWith({ email: "alice@example.test", otp: "123456" });
      expect(pendingEmail()).toBe("");
      expect(getSession).toHaveBeenCalledWith({ query: { disableCookieCache: true } });
      expect(sendVerificationEmail).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows a rejected code without leaving the screen", async () => {
    // The SDK has no code for OTP errors: it files them under the status and keeps the text.
    verifyEmailOtp.mockRejectedValue(new AuthApiError("Invalid OTP", 400, "validation_failed"));
    render(<AuthForm mode="verify-email" next="/" initialEmail="alice@example.test" />);
    fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
    await screen.findByText("That code is wrong. Check it or send a new one.");
    expect(getSession).not.toHaveBeenCalled();
  });

  it("links sign-in to the reset screen, carrying the typed address", () => {
    render(<AuthForm mode="sign-in" next="/add/1" />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.test" } });
    const link = screen.getByRole("link", { name: "Forgot password?" });
    expect(link.getAttribute("href")).toBe("/auth/forgot-password?next=%2Fadd%2F1");
    fireEvent.click(link, { button: 1 }); // a middle click: jsdom does not navigate, the handler still runs
    expect(pendingEmail()).toBe("a@b.test");
  });

  it("resets the password with an emailed code, then signs in", async () => {
    forgetPassword.mockResolvedValue({ data: { success: true } });
    resetPassword.mockRejectedValueOnce(new AuthApiError("OTP expired", 400, "validation_failed"))
      .mockResolvedValueOnce({ data: { success: true } });
    signIn.mockResolvedValue({ data: { user: { emailVerified: true } } });
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, replace });
    try {
      render(<AuthForm mode="forgot-password" next="/account" initialEmail="a@b.test" codeSent={false} />);
      fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
      await screen.findByText(/a code is on its way/);
      expect(forgetPassword).toHaveBeenCalledWith({ email: "a@b.test" });

      fireEvent.change(screen.getByLabelText("Code from the email"), { target: { value: "111111" } });
      fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new-password-1" } });
      fireEvent.click(screen.getByRole("button", { name: /Set password and sign in/ }));
      await screen.findByText("That code has expired. Send a new one.");
      expect(signIn).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: /Set password and sign in/ }));
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/account"));
      expect(resetPassword).toHaveBeenLastCalledWith({ email: "a@b.test", otp: "111111", password: "new-password-1" });
      expect(signIn).toHaveBeenCalledWith({ email: "a@b.test", password: "new-password-1" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends a reset whose sign-in fails to sign-in with a notice", async () => {
    resetPassword.mockResolvedValue({ data: { success: true } });
    signIn.mockRejectedValue(new TypeError("Failed to fetch"));
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, replace });
    try {
      render(<AuthForm mode="forgot-password" next="/" initialEmail="a@b.test" />);
      fireEvent.change(screen.getByLabelText("Code from the email"), { target: { value: "111111" } });
      fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new-password-1" } });
      fireEvent.click(screen.getByRole("button", { name: /Set password and sign in/ }));
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/sign-in?next=%2F&password=reset"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
