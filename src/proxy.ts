import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, appPassword, isValidBasicAuth, isValidSession, sessionToken } from "@/lib/auth";

/**
 * Optional password gate. When APP_PASSWORD is set, every page and API route
 * needs the session cookie from the sign-in page (or, for scripts, HTTP Basic
 * auth with any username and that password). Keep it set on any public
 * deployment: the chat endpoint spends AI credits.
 */
export function proxy(request: NextRequest) {
  if (!appPassword()) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  // The sign-in page and the form it posts to must be reachable signed out.
  if (pathname === "/signin" || pathname === "/api/signin") return NextResponse.next();
  // The scheduler can't sign in; that route checks CRON_SECRET itself.
  if (pathname === "/api/thoughts/tick") return NextResponse.next();

  if (isValidSession(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (isValidBasicAuth(request.headers.get("authorization"))) {
    // A browser that signed in with the old password popup keeps going, and
    // gets the cookie so it stays signed in once the popup is gone.
    const response = NextResponse.next();
    response.cookies.set(SESSION_COOKIE, sessionToken()!, {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
    });
    return response;
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/signin";
  url.search = "";
  if (pathname !== "/" || search) url.searchParams.set("next", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
