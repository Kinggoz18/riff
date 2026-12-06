import type { IsoTime, User } from "./types.js";

/** The one person of a build without sign-in (`deployment.identity` is "single"). Every record they make is theirs. */
export const SINGLE_USER: User = { id: "local", name: "You" };

/** The cookie that carries a signed-in person's session, where people sign in. httpOnly, Secure, SameSite=Lax, host-only. */
export const SESSION_COOKIE = "__Host-riff_session";

/** What an email code is for. */
export type CodePurpose = "sign-in" | "reset";

export type SessionGrant = { token: string; expiresAt: IsoTime };

/**
 * How a sign-in ended. `signed-in`: a new session. `two-step`: the password was right and a code was sent; finish with the
 * ticket and that code. `deleted`: the account is waiting to be removed and can still be restored until the given time.
 */
export type SignInResult =
  | { status: "signed-in"; session: SessionGrant; user: User }
  | { status: "two-step"; ticket: string }
  | { status: "deleted"; restoreUntil: IsoTime };

/**
 * Where a request came from, for rate limits and the sign-in log, and the session token the browser already holds: a
 * sign-in ends that session, so every sign-in gets a new token.
 */
export type RequestMeta = { ip: string; userAgent: string; previousToken?: string | null };

/**
 * Sign-in for a build where people sign in (`deployment.identity` is "accounts"). The app's sign-in page and account API
 * call it; the build that has accounts supplies it.
 *
 * Contract:
 * - requestCode sends a code to the address and resolves the same way whether or not it has an account, so the answer
 *   never tells anyone which addresses are known. Too many requests reject with RiffError "rate_limited".
 * - A wrong, used or expired code, a wrong password, or an unknown ticket rejects with "unauthorized", saying nothing
 *   about which part was wrong. Too many tries reject with "rate_limited".
 * - signInWithCode makes the account on first use; a correct code also verifies the address.
 * - Every new session gets a new token. userForSession returns null for an unknown, expired or signed-out token, and for
 *   an account that is disabled or being deleted.
 * - resetPassword sets a new password after a code and signs out every other session.
 */
export interface AccountService {
  requestCode(input: { email: string; purpose: CodePurpose; ip: string }): Promise<void>;
  /** With `restore`, an account that is being deleted is kept (while it still can be) and signed in. */
  signInWithCode(input: { email: string; code: string; restore?: boolean } & RequestMeta): Promise<SignInResult>;
  signInWithPassword(input: { email: string; password: string } & RequestMeta): Promise<SignInResult>;
  completeTwoStep(input: { ticket: string; code: string } & RequestMeta): Promise<SignInResult>;
  resetPassword(input: { email: string; code: string; newPassword: string } & RequestMeta): Promise<SignInResult>;
  /** `renewed` is set when this use moved the session's end later: send the cookie again with the new expiry. */
  userForSession(token: string): Promise<{ user: User; sessionId: string; renewed: SessionGrant | null } | null>;
  signOut(token: string, ip: string): Promise<void>;
  /** Emails the signed-in person a code that confirms deleting their account. */
  requestDeletionCode(token: string, ip: string): Promise<void>;
  /**
   * Deletes the signed-in person's account after a correct code: every session ends, running work stops, and everything
   * is removed once the restore window passes. Returns when it can still be restored.
   */
  deleteAccount(input: { token: string; code: string; ip: string }): Promise<{ restoreUntil: IsoTime }>;
  /** Whether "Continue with Google" is offered (the build has a Google client). */
  googleEnabled(): boolean;
  /** Starts a Google sign-in; returns where to send the browser. `next` is a path of this app to come back to. */
  startGoogle(input: { next: string }): Promise<{ url: string }>;
  /**
   * Finishes a Google sign-in from the callback's `code` and `state`. A Google account whose email Google has verified
   * makes or links the account with that email. Wrong, used or expired states reject with "unauthorized".
   */
  finishGoogle(input: { code: string; state: string } & RequestMeta): Promise<GoogleOutcome>;
}

/** Why a Google sign-in was refused, for the sign-in page to say in its own words. */
export type GoogleRefusal = "expired" | "unverified" | "linked-elsewhere" | "failed";
export type GoogleOutcome = { status: "done"; result: SignInResult; next: string } | { status: "refused"; reason: GoogleRefusal };
