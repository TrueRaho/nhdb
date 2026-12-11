import { describe, expect, it } from "vitest";
import { authErrorMessage, isUnverified, NETWORK_MESSAGE, readAuthFailure } from "./errors";

// What the SDK throws: an Error subclass with a normalized code and a status.
function thrown(code: string, message: string) {
  return Object.assign(new Error(message), { code, status: 400, name: "AuthApiError" });
}

describe("readAuthFailure", () => {
  it("reads a thrown SDK error and words the codes people meet", () => {
    expect(readAuthFailure(thrown("invalid_credentials", "Invalid login credentials")))
      .toEqual({ code: "invalid_credentials", message: "Wrong email or password." });
    expect(readAuthFailure(thrown("user_already_exists", "x"))?.message).toMatch(/already exists/);
  });

  it("reads a { error } result too, keeping the server's text for unknown codes", () => {
    expect(readAuthFailure({ code: "SOMETHING_NEW", message: " Server said no " }))
      .toEqual({ code: "SOMETHING_NEW", message: "Server said no" });
  });

  it("words the OTP errors, which the SDK files under a status code", () => {
    expect(readAuthFailure(thrown("validation_failed", "Invalid OTP"))?.message).toMatch(/code is wrong/);
    expect(readAuthFailure(thrown("validation_failed", "OTP expired"))?.message).toMatch(/expired/);
    expect(readAuthFailure(thrown("feature_not_supported", "Too many attempts"))?.message).toMatch(/Too many wrong codes/);
  });

  it("is null for errors that are not an auth answer", () => {
    expect(readAuthFailure(new TypeError("Failed to fetch"))).toBeNull();
    expect(readAuthFailure(undefined)).toBeNull();
    expect(readAuthFailure({ code: 3 })).toBeNull();
  });
});

describe("isUnverified", () => {
  it("knows both spellings of an unverified address", () => {
    expect(isUnverified(readAuthFailure(thrown("email_not_confirmed", "x")))).toBe(true);
    expect(isUnverified(readAuthFailure({ code: "EMAIL_NOT_VERIFIED", message: "x" }))).toBe(true);
    expect(isUnverified(readAuthFailure(thrown("invalid_credentials", "x")))).toBe(false);
    expect(isUnverified(null)).toBe(false);
  });
});

describe("authErrorMessage", () => {
  it("separates a wrong password from an unreachable service", () => {
    expect(authErrorMessage(thrown("invalid_credentials", ""), "fallback")).toBe("Wrong email or password.");
    expect(authErrorMessage(new TypeError("Failed to fetch"), "fallback")).toBe(NETWORK_MESSAGE);
    expect(authErrorMessage({ code: "validation_failed", message: "" }, "fallback")).toBe("fallback");
  });
});
