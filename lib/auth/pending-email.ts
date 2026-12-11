// The address waiting for verification, carried from sign-up (or an unverified
// sign-in) to /auth/verify-email.
//
// Neon Auth creates no session until the address is verified, so the verify
// screen cannot learn it from the session, and without it the screen asked for
// an address the user had typed a second earlier. A cookie rather than the URL:
// the address stays out of request logs and browser history. It is scoped to
// /auth, lives an hour, and is only ever shown back to the person who typed it.

export const PENDING_EMAIL_COOKIE = "nhdb_verify_email";
const MAX_AGE_SECONDS = 60 * 60;
const MAX_EMAIL = 254;

/** The cookie's value as an address, or "" when it is missing or not one. */
export function readPendingEmail(raw: string | undefined): string {
  if (!raw) return "";
  let email: string;
  try {
    email = decodeURIComponent(raw).trim();
  } catch {
    return "";
  }
  return email.length <= MAX_EMAIL && /^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+$/.test(email) ? email : "";
}

export function rememberPendingEmail(email: string): void {
  const value = readPendingEmail(encodeURIComponent(email));
  if (!value) return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${PENDING_EMAIL_COOKIE}=${encodeURIComponent(value)}; Path=/auth; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

export function forgetPendingEmail(): void {
  document.cookie = `${PENDING_EMAIL_COOKIE}=; Path=/auth; Max-Age=0; SameSite=Lax`;
}
