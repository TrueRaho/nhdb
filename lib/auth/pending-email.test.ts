// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetPendingEmail, PENDING_EMAIL_COOKIE, readPendingEmail, rememberPendingEmail } from "./pending-email";

// The cookie is scoped to /auth, so read it from a page there.
const cookieValue = () => document.cookie.split("; ").find((c) => c.startsWith(`${PENDING_EMAIL_COOKIE}=`))?.split("=")[1];

beforeEach(() => window.history.pushState(null, "", "/auth/verify-email"));
afterEach(() => {
  forgetPendingEmail();
  window.history.pushState(null, "", "/");
});

describe("readPendingEmail", () => {
  it("reads an encoded address back", () => {
    expect(readPendingEmail(encodeURIComponent("Alice+nhdb@example.test"))).toBe("Alice+nhdb@example.test");
  });

  it("refuses anything that is not one address", () => {
    for (const raw of [undefined, "", "%", "not-an-address", "a b@example.test", "a@b@c", encodeURIComponent("a@b\nSet-Cookie: x=1"),
      encodeURIComponent(`${"a".repeat(250)}@example.test`)]) {
      expect(readPendingEmail(raw), String(raw)).toBe("");
    }
  });
});

describe("the pending-email cookie", () => {
  it("is set for /auth only and cleared again", () => {
    rememberPendingEmail(" alice@example.test ");
    expect(readPendingEmail(cookieValue())).toBe("alice@example.test");
    window.history.pushState(null, "", "/");
    expect(cookieValue()).toBeUndefined();
    window.history.pushState(null, "", "/auth/verify-email");
    forgetPendingEmail();
    expect(cookieValue()).toBeUndefined();
  });

  it("does not store what is not an address", () => {
    rememberPendingEmail("no address here");
    expect(cookieValue()).toBeUndefined();
  });
});
