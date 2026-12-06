import { cookies } from "next/headers";
import { RiffError, SESSION_COOKIE, type AccountService, type Identity, type SessionGrant, type User } from "@riff/core";

/** One look-up per request: the same request asks who is acting many times. Keyed by the request's cookie store. */
const perRequest = new WeakMap<object, Promise<User>>();

/**
 * Who is acting where people sign in: the person whose session cookie came with this request. A request without a valid
 * session is refused with "unauthorized", which the routes answer as 401 and the proxy has already sent to sign-in.
 */
export class SessionIdentity implements Identity {
  constructor(private readonly accounts: () => Promise<AccountService | null>) {}

  async currentUser(): Promise<User> {
    const jar = await cookies();
    let found = perRequest.get(jar);
    if (!found) {
      found = this.resolve(jar, jar.get(SESSION_COOKIE)?.value ?? "");
      perRequest.set(jar, found);
    }
    return found;
  }

  private async resolve(jar: Awaited<ReturnType<typeof cookies>>, token: string): Promise<User> {
    const accounts = await this.accounts();
    const hit = token && accounts ? await accounts.userForSession(token) : null;
    if (!hit) throw new RiffError("unauthorized", "Sign in to continue.", "Sign in with your email, then try again.");
    if (hit.renewed) renew(jar, hit.renewed);
    return hit.user;
  }
}

/**
 * Sends the session cookie again with its later end, so a session in use keeps going (a 30-day sliding lifetime). Route
 * handlers may set cookies; a page being drawn may not, and there the next API call renews it instead.
 */
function renew(jar: Awaited<ReturnType<typeof cookies>>, grant: SessionGrant): void {
  try {
    jar.set(SESSION_COOKIE, grant.token, { httpOnly: true, secure: true, sameSite: "lax", path: "/", expires: new Date(grant.expiresAt) });
  } catch {
    // Not writable while a page is drawn.
  }
}
