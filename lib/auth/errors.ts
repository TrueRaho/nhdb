// What went wrong in an auth call, in words for the person at the form.
//
// The browser client of @neondatabase/auth does not return Better Auth's
// `{ data, error }` on a failed request: its fetch hook throws an `AuthApiError`
// carrying a *normalized* code (`invalid_credentials`, `email_not_confirmed`, …;
// Neon's docs, "Handling errors"). Some calls still resolve with `{ error }`.
// Read both shapes here, so a wrong password is not reported as the service
// being down — every thrown error used to land in the "could not reach" branch.
//
// Duck-typed rather than `isAuthError` from the SDK: a `{ error }` result is no
// AuthError instance, and this module stays free of the SDK's weight.

export type AuthFailure = {
  /** Normalized SDK code, or Better Auth's own name where the SDK keeps it. */
  code: string;
  /** Text to show; empty when the server sent none and the code has no wording. */
  message: string;
};

// Both spellings: the SDK normalizes thrown errors, a `{ error }` result may not.
const UNVERIFIED = new Set(["email_not_confirmed", "EMAIL_NOT_VERIFIED"]);

const MESSAGES: Record<string, string> = {
  invalid_credentials: "Wrong email or password.",
  INVALID_EMAIL_OR_PASSWORD: "Wrong email or password.",
  user_already_exists: "An account with this email already exists. Sign in instead.",
  USER_ALREADY_EXISTS: "An account with this email already exists. Sign in instead.",
  email_exists: "An account with this email already exists. Sign in instead.",
  weak_password: "Use a password of at least 8 characters.",
  email_address_invalid: "Enter a valid email address.",
  over_request_rate_limit: "Too many attempts. Wait a minute and try again.",
  over_email_send_rate_limit: "Too many emails sent. Wait a few minutes and try again.",
};

// The email-OTP plugin's errors have no SDK mapping: the SDK files them under a
// status code (`validation_failed`, …) and keeps only the server's text, so the
// text is what identifies them. Better Auth's wording, lowercased.
const OTP_MESSAGES: Record<string, string> = {
  "invalid otp": "That code is wrong. Check it or send a new one.",
  "otp expired": "That code has expired. Send a new one.",
  "too many attempts": "Too many wrong codes. Send a new one.",
};

/**
 * The failure in `error`, or null when it is not an auth answer. An answer has a
 * code (the SDK's errors) or an HTTP status (better-fetch's `{ error }`); the
 * fetch itself failing throws a plain TypeError with neither.
 */
export function readAuthFailure(error: unknown): AuthFailure | null {
  if (!error || typeof error !== "object") return null;
  const { code, message, status } = error as { code?: unknown; message?: unknown; status?: unknown };
  const named = typeof code === "string" && code !== "";
  if (!named && typeof status !== "number") return null;
  const key = named ? code : `http_${status}`;
  const text = typeof message === "string" ? message.trim() : "";
  return { code: key, message: MESSAGES[key] ?? OTP_MESSAGES[text.toLowerCase()] ?? text };
}

export function isUnverified(failure: AuthFailure | null): boolean {
  return failure !== null && UNVERIFIED.has(failure.code);
}

export const NETWORK_MESSAGE = "Could not reach the sign-in service. Please try again.";

/**
 * The sentence to show for `error`: the auth service's own answer when there is
 * one, `fallback` when it answered without words, the network message otherwise.
 */
export function authErrorMessage(error: unknown, fallback: string): string {
  const failure = readAuthFailure(error);
  if (!failure) return NETWORK_MESSAGE;
  return failure.message || fallback;
}
