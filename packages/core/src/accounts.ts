import type { IsoTime, User } from "./types.js";

/** The one person of a build without sign-in (`deployment.identity` is "single"). Every record they make is theirs. */
export const SINGLE_USER: User = { id: "local", name: "You" };

/** The cookie that carries a signed-in person's session, where people sign in. httpOnly, Secure, SameSite=Lax, host-only. */
export const SESSION_COOKIE = "__Host-riff_session";

/** The cookie that remembers a passed bot check, so a returning person is rarely asked again. httpOnly, Secure, Lax. */
export const BOT_PASS_COOKIE = "__Host-riff_check";

/** The action the sign-in page's bot check is made for; the server refuses a check made for anything else. */
export const BOT_CHECK_ACTION = "sign-in";

/**
 * What the sign-in page needs to run the bot check. `remembered`: this browser's pass still counts, so the page runs the
 * check only if a step is refused for want of one.
 */
export type BotCheckWidget = { provider: "turnstile"; siteKey: string; action: string; remembered: boolean };

/** A passed check to remember in the browser, until `expiresAt`. */
export type BotPass = { value: string; expiresAt: IsoTime };

/** The signed-in person's account as Settings shows it: the address, and the ways in. */
export type AccountSettings = { email: string | null; google: boolean; password: boolean; twoStep: boolean };

/** What an email code is for. */
export type CodePurpose = "sign-in" | "reset";

/**
 * What someone chose when making an account: `terms`, that they agree to the Terms and the Privacy Policy (an account is
 * never made without it), and `news`, whether they want news and offers by email (off unless they tick it).
 */
export type SignUpChoices = { terms: boolean; news: boolean };

/**
 * The choices a request carries, read strictly: only `terms: true` agrees to the Terms, and news counts only with it.
 * Undefined when the Terms were not agreed to, so nothing about making an account is passed on.
 */
export function readSignUpChoices(raw: unknown): SignUpChoices | undefined {
  if (!raw || typeof raw !== "object" || (raw as { terms?: unknown }).terms !== true) return undefined;
  return { terms: true, news: (raw as { news?: unknown }).news === true };
}

/** A code is on its way (or, for a reset of an address with no account, nothing is): another may be asked for after this many seconds. */
export type CodeRequested = { resendInSec: number };

export type SessionGrant = { token: string; expiresAt: IsoTime };

/**
 * How a sign-in ended. `signed-in`: a new session. `two-step`: the password was right and a code was sent; finish with the
 * ticket and that code. `deleted`: the account is waiting to be removed and can still be restored until the given time.
 * `new-account`: the code was right but no account uses that email, and making one needs the Terms agreed to
 * (`signUp`); the code was not used up, so the same code finishes it.
 */
export type SignInResult =
  | { status: "signed-in"; session: SessionGrant; user: User }
  | { status: "two-step"; ticket: string }
  | { status: "deleted"; restoreUntil: IsoTime }
  | { status: "new-account" };

/**
 * Where a request came from, for rate limits and the sign-in log, and the session token the browser already holds: a
 * sign-in ends that session, so every sign-in gets a new token.
 */
export type RequestMeta = {
  ip: string;
  userAgent: string;
  previousToken?: string | null;
  /** The country the network says the request came from (two capital letters), where known: a build may refuse new accounts from some. */
  country?: string | null;
};

/**
 * Sign-in for a build where people sign in (`deployment.identity` is "accounts"). The app's sign-in page and account API
 * call it; the build that has accounts supplies it.
 *
 * Contract:
 * - requestCode resolves the same way whether or not the address has an account, so the answer never tells anyone which
 *   addresses are known. A sign-in code is always sent (signing in with it makes the account, with the Terms agreed to);
 *   a reset code only to an address with an account, and nothing at all otherwise. It answers when another code may be
 *   asked for. Too many requests reject with RiffError "rate_limited", carrying `retryAfterSec`.
 * - A wrong, used or expired code, a wrong password, or an unknown ticket rejects with "unauthorized", saying nothing
 *   about which part was wrong. Too many tries reject with "rate_limited".
 * - signInWithCode makes the account on first use only with `signUp.terms`; without it a correct code for an address
 *   with no account answers `new-account` and stays usable. A correct code also verifies the address. No step makes an
 *   account without the Terms agreed to; signing in to an account that exists never needs them.
 * - Every new session gets a new token. userForSession returns null for an unknown, expired or signed-out token, and for
 *   an account that is disabled or being deleted.
 * - resetPassword sets a new password after a code and signs out every other session.
 */
/** How a signed-in person proves a change to how they sign in: the current password, or a code emailed to them. */
export type AccountProof = { currentPassword: string } | { code: string };

export interface AccountService {
  requestCode(input: { email: string; purpose: CodePurpose; ip: string }): Promise<CodeRequested>;
  /**
   * With `restore`, an account that is being deleted is kept (while it still can be) and signed in. `signUp`: what the
   * person chose, when the page offered making an account; it counts only if the account is made now.
   */
  signInWithCode(input: { email: string; code: string; restore?: boolean; signUp?: SignUpChoices } & RequestMeta): Promise<SignInResult>;
  signInWithPassword(input: { email: string; password: string } & RequestMeta): Promise<SignInResult>;
  completeTwoStep(input: { ticket: string; code: string } & RequestMeta): Promise<SignInResult>;
  resetPassword(input: { email: string; code: string; newPassword: string } & RequestMeta): Promise<SignInResult>;
  /** `renewed` is set when this use moved the session's end later: send the cookie again with the new expiry. */
  userForSession(token: string): Promise<{ user: User; sessionId: string; renewed: SessionGrant | null } | null>;
  signOut(token: string, ip: string): Promise<void>;
  /** What Settings, Account shows for the signed-in person; null when the session is not valid. */
  accountSettings(token: string): Promise<AccountSettings | null>;
  /** Emails the signed-in person a code that confirms deleting their account. */
  requestDeletionCode(token: string, ip: string): Promise<void>;
  /** Emails the signed-in person a code that confirms a change to how they sign in (adding a password). */
  requestChangeCode(token: string, ip: string): Promise<void>;
  /**
   * Sets or changes the signed-in person's password, proved by the current password or a code from `requestChangeCode`.
   * Every other session ends; this one stays. Returns how many ended.
   */
  setPassword(input: { token: string; newPassword: string; proof: AccountProof; ip: string }): Promise<{ signedOut: number }>;
  /** Turns the email code after a password sign-in on or off, proved like `setPassword`. Turning it on needs a password. */
  setTwoStep(input: { token: string; on: boolean; proof: AccountProof; ip: string }): Promise<void>;
  /** Ends every other session of the signed-in person; this one stays. Returns how many ended. */
  signOutEverywhere(input: { token: string; ip: string }): Promise<{ signedOut: number }>;
  /** Removes Google as a way in. Refused while Google is the only one (no verified email to send a code to). */
  unlinkGoogle(input: { token: string; ip: string }): Promise<void>;
  /**
   * Deletes the signed-in person's account after a correct code: every session ends, running work stops, and everything
   * is removed once the restore window passes. Returns when it can still be restored.
   */
  deleteAccount(input: { token: string; code: string; ip: string }): Promise<{ restoreUntil: IsoTime }>;
  /** Whether "Continue with Google" is offered (the build has a Google client). */
  googleEnabled(): boolean;
  /**
   * Starts a Google sign-in; returns where to send the browser. `next` is a path of this app to come back to. `signUp`
   * is what the person chose before leaving, kept with the sign-in's state until Google sends them back. It takes no bot
   * check: Google's own sign-in checks for bots.
   */
  startGoogle(input: { next: string; signUp?: SignUpChoices }): Promise<{ url: string }>;
  /**
   * Finishes a Google sign-in from the callback's `code` and `state`. A Google account whose email Google has verified
   * links the account with that email, or makes one when the start carried `signUp.terms`; without it the refusal is
   * `no-account`. Wrong, used or expired states reject with "unauthorized".
   */
  finishGoogle(input: { code: string; state: string } & RequestMeta): Promise<GoogleOutcome>;
  /**
   * The bot check the sign-in page runs for this visitor, or null when none is set up. `remembered` says whether the
   * visitor's pass (the `BOT_PASS_COOKIE` value) still counts, so the page need not run it.
   */
  botCheckFor(pass: string | null): Promise<BotCheckWidget | null>;
  /**
   * Checks a step that may make an account or send email: asking for an email code (to sign in, sign up or reset a
   * password). Continue with Google needs none. A remembered pass that still counts lets it through. Otherwise the
   * check's token must pass the provider's verify call, once, for this site's host and `BOT_CHECK_ACTION`, and a new pass
   * comes back to remember. A missing or failed check rejects with "unauthorized" and a plain sentence; nothing is sent.
   * It is the only "unauthorized" these steps answer, so the page knows to run the check.
   * `email` (when known) lets a pass count the accounts it makes, so one solved check cannot make accounts without end.
   */
  checkBot(input: { token: string | null; pass: string | null; ip: string; host: string; email?: string | null }): Promise<{ pass: BotPass | null }>;
}

/** Why a Google sign-in was refused, for the sign-in page to say in its own words. */
export type GoogleRefusal = "expired" | "unverified" | "linked-elsewhere" | "no-account" | "region" | "failed";
/**
 * How Continue with Google ended. `next` is where the person was going, kept from when they started: a refusal carries it
 * too when it is still known, so the sign-in page can send them there once they get in another way.
 */
export type GoogleOutcome = { status: "done"; result: SignInResult; next: string } | { status: "refused"; reason: GoogleRefusal; next?: string };
