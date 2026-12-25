import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The password gate. When APP_PASSWORD is set, every page and API route needs
 * a session cookie, which the sign-in page sets once the password is right.
 * The cookie holds an HMAC of the password, so changing APP_PASSWORD signs
 * every device out, and the password itself is never stored on the phone.
 */
export const SESSION_COOKIE = "mindmahp_session";
/** A year: signing in on a phone should be a one-time thing. */
export const SESSION_MAX_AGE = 60 * 60 * 24 * 365;

export const appPassword = () => process.env.APP_PASSWORD || null;

/** People paste passwords with stray spaces or line breaks; ignore those. */
export const normalisePassword = (value: string) => value.replace(/^\s+|\s+$/g, "");

function sameText(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkPassword(given: string) {
  const password = appPassword();
  return password !== null && sameText(normalisePassword(given), normalisePassword(password));
}

export function sessionToken() {
  const password = appPassword();
  if (!password) return null;
  return createHmac("sha256", normalisePassword(password)).update("mindmahp-session-v1").digest("base64url");
}

export function isValidSession(cookie: string | undefined) {
  const token = sessionToken();
  return Boolean(token && cookie && sameText(cookie, token));
}

/** Older links and scripts still send HTTP Basic auth (any username). */
export function isValidBasicAuth(header: string | null) {
  const [scheme, encoded] = (header ?? "").split(" ");
  if (scheme !== "Basic" || !encoded) return false;
  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    return checkPassword(decoded.slice(decoded.indexOf(":") + 1));
  } catch {
    return false;
  }
}

/** Only same-site paths, so the sign-in page can't be used to bounce people elsewhere. */
export function safeNext(next: string | null | undefined) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/signin") ? next : "/";
}
