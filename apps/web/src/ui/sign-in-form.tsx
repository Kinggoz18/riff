"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { BotCheckWidget } from "@riff/core";
import { brand } from "@/brand";
import { sendJson, type Fail } from "@/settings/api";
import { useBotCheck } from "./bot-check";
import { ErrorLine, FieldLabel } from "./fields";
import { CloseIcon } from "./nav-icons";
import { WelcomeFrame } from "./welcome-frame";
import { Wordmark } from "./wordmark";

/**
 * The sign-in card shown over a page a guest is looking around (`deployment.guests`), instead of the sign-in page. It keeps
 * what the person had made on the page: nothing kept in this browser is cleared, and signing in calls `onSignedIn` instead
 * of leaving. Continue with Google comes back to `next`.
 */
export type InPlaceSignIn = { next: string; onSignedIn: () => void; onClose: () => void; titleId: string };

type Step = "email" | "code" | "password" | "two-step" | "forgot" | "reset" | "new-account" | "deleted" | "restore" | "region";
/** Sign in to an account that exists, or create one: each with its own fields, and a link between them. */
export type Mode = "sign-in" | "create";
type Reply = { ok: true; resendInSec?: number } | { status: "signed-in" } | { status: "two-step"; ticket: string } | { status: "deleted"; restoreUntil: string } | { status: "new-account" };

const QUESTIONS: Record<Step, string> = {
  email: "Sign in to Riff",
  code: "Check your email",
  password: "Sign in with your password",
  "two-step": "Check your email",
  forgot: "Reset your password",
  reset: "Set a new password",
  "new-account": "Create your Riff account",
  deleted: "This account is being deleted",
  restore: "Restore your account",
  region: "Riff Online isn't available in your country yet",
};

/** The heading of a step in a mode: only the first step reads differently when creating an account. */
export function questionFor(step: Step, mode: Mode): string {
  return step === "email" && mode === "create" ? "Create your Riff account" : QUESTIONS[step];
}

/** Why Create an account's ways in are locked until the Terms box is ticked. */
export const TERMS_NEEDED = "Agree to the Terms and Privacy Policy to continue.";

/** Under every step that sent a code. */
export const SPAM_NOTE = "Not there? Check your spam folder.";

/** "0:42": the wait before another code may be asked for, as the resend button shows it. */
export function countdown(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The mode the page opens in: Create an account when a link asks for it, or when Google found no account to sign in to. */
export function initialMode(sp: Pick<URLSearchParams, "get">): Mode {
  return sp.get("mode") === "create" || sp.get("problem") === "google-no-account" ? "create" : "sign-in";
}

/** Refused because Riff Online is not sold in the person's country: the account API answers 451, Google comes back with this. */
const REGION_STATUS = 451;

/** Where to go after signing in: a page of this app only, never another site. */
export function nextPath(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") && !raw.startsWith("/sign-in") ? raw : "/";
}

/** What the page says when Google sends someone back without signing them in (`?problem=` from the account API). */
const GOOGLE_PROBLEMS: Record<string, Fail> = {
  "google-expired": { message: "That Google sign-in took too long.", hint: "Try again." },
  "google-unverified": { message: "Google hasn't verified that email address.", hint: "Verify it with Google, or sign in with an email code." },
  "google-linked-elsewhere": { message: "This account is linked to a different Google account.", hint: "Use that one, or sign in with an email code." },
  "google-no-account": { message: "There's no Riff account for that Google account yet.", hint: "Agree to the Terms below, then continue with Google to create one." },
  "google-failed": { message: "Google sign-in didn't finish.", hint: "Try again, or sign in with an email code." },
  check: { message: "We couldn't confirm you're a person.", hint: "Try again." },
};

/** Google's mark, as its sign-in guidelines ask for on a Continue with Google button. */
function GoogleMark({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/**
 * Forgets what the app kept in this browser (drafts, the open project, pane sizes: every `riff.` key). The sign-in page
 * is shown before someone signs in, so whatever is there belongs to whoever used this browser before them.
 */
export function forgetThisBrowser(stores: Storage[] = [window.sessionStorage, window.localStorage]): void {
  for (const store of stores) {
    try {
      for (const key of Object.keys(store)) if (key.startsWith("riff.")) store.removeItem(key);
    } catch {
      // Storage switched off in this browser: nothing was kept.
    }
  }
}

/** Until the server says otherwise, a new code may be asked for after a minute. */
const RESEND_AFTER_SEC = 60;

/**
 * Sign in, or create an account. `news`: offer the news and offers box when creating one (where this build sends email
 * beyond the account's own). Only builds where people sign in show this form at all.
 */
export function SignInForm({ google = false, botCheck = null, freeAppUrl = null, news = false, inPlace = null }: { google?: boolean; botCheck?: BotCheckWidget | null; /** Where the free app is, for someone in a country where this is not sold. */ freeAppUrl?: string | null; news?: boolean; inPlace?: InPlaceSignIn | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  const bot = useBotCheck(botCheck);
  const googleStart = useRef<HTMLFormElement>(null);
  const [mode, setMode] = useState<Mode>(() => initialMode(sp));
  const [step, setStep] = useState<Step>(() => (sp.get("deleted") ? "deleted" : sp.get("problem") === "google-region" ? "region" : "email"));
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [ticket, setTicket] = useState("");
  const [terms, setTerms] = useState(false);
  const [wantsNews, setWantsNews] = useState(false);
  const [restoreUntil, setRestoreUntil] = useState(() => sp.get("deleted") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Fail | null>(() => GOOGLE_PROBLEMS[sp.get("problem") ?? ""] ?? null);
  const [wait, setWait] = useState(0);
  const termsId = useId();
  const newsId = useId();

  const next = inPlace ? inPlace.next : nextPath(sp.get("next"));
  useEffect(() => {
    // The sign-in page starts a new person's visit; over a page, the guest's own drafts stay.
    if (!inPlace) forgetThisBrowser();
    // Back from Google's page: this page may come back from the browser's cache as it was left, still busy.
    const shown = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  /** `checked`: a step that may make an account or send email, which carries the bot check (where there is one). */
  async function send(action: string, body: Record<string, string | boolean>, checked = false): Promise<Reply | null> {
    setBusy(true);
    setError(null);
    try {
      const check = checked ? await bot.token() : null;
      const res = await sendJson<Reply>(`/api/account/${action}`, "POST", check ? { ...body, check } : body);
      if (checked) bot.after(res.ok ? "passed" : res.status === 401 ? "refused" : "other");
      if (!res.ok) {
        // Nothing else can be done here from that country, so the form gives way to the free app.
        if (res.status === REGION_STATUS) setStep("region");
        else setError({ message: res.message, hint: res.hint });
        // Asked again too soon: the resend button counts down to when the server takes the next one.
        if (res.retryAfterSec) setWait(res.retryAfterSec);
        return null;
      }
      return res.data;
    } finally {
      setBusy(false);
    }
  }

  /**
   * Continue with Google: a plain form post, so the browser goes on to Google. Creating an account carries the boxes the
   * person ticked; signing in carries neither. No bot check: Google runs its own.
   */
  function continueWithGoogle(): void {
    const form = googleStart.current;
    if (busy || !form || (mode === "create" && !terms)) return;
    setBusy(true);
    setError(null);
    form.submit();
  }

  function land(reply: Reply | null): void {
    if (!reply || "ok" in reply) return;
    if (reply.status === "signed-in") {
      if (inPlace) {
        inPlace.onSignedIn();
        return;
      }
      router.replace(next);
      router.refresh();
    } else if (reply.status === "two-step") {
      setTicket(reply.ticket);
      setCode("");
      setStep("two-step");
    } else if (reply.status === "new-account") {
      // The code was right and is still good: agreeing to the Terms here makes the account with it.
      setMode("create");
      setStep("new-account");
    } else {
      setRestoreUntil(reply.restoreUntil);
      setStep("deleted");
    }
  }

  async function askCode(purpose: "sign-in" | "reset", then: Step): Promise<void> {
    const reply = await send("code", { email, purpose }, true);
    if (!reply) return;
    setCode("");
    setWait("ok" in reply && typeof reply.resendInSec === "number" && reply.resendInSec > 0 ? Math.ceil(reply.resendInSec) : RESEND_AFTER_SEC);
    setStep(then);
  }

  /** What the code sign-in carries when this is making an account: the Terms, and the news choice. */
  const signUp = (): Record<string, boolean> => (mode === "create" && terms ? { terms: true, news: news && wantsNews } : {});

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (step === "email") {
      if (mode === "create" && !terms) return;
      await askCode("sign-in", "code");
    } else if (step === "code" || step === "new-account") {
      if (step === "new-account" && !terms) return;
      land(await send("sign-in", { email, code, ...signUp() }));
    } else if (step === "password") land(await send("password", { email, password }));
    else if (step === "two-step") land(await send("two-step", { ticket, code }));
    else if (step === "forgot") await askCode("reset", "reset");
    else if (step === "reset") land(await send("reset", { email, code, password }));
    else if (step === "restore") land(await send("restore", { email, code }));
  }

  function restart(): void {
    setStep("email");
    setCode("");
    setPassword("");
    setTicket("");
    setError(null);
  }

  /** Sign in, or Create an account: the same email carries over, and the form starts again at its first step. */
  function switchMode(to: Mode): void {
    setMode(to);
    restart();
  }

  // A step that sends a code waits for the bot check to hand back a token (a remembered pass needs none), so it never
  // goes out only to be refused. Cloudflare can take a while to load.
  const checking = bot.status !== "ready";
  const checkLine = botCheck && bot.status !== "ready" ? (
    bot.status === "waiting"
      ? <p className="sign-in-check text-xs text-muted" role="status">Checking you&apos;re human…</p>
      : <p className="sign-in-check text-xs text-muted" role="status">The human check didn&apos;t finish. <button type="button" className="text-link" onClick={bot.retry}>Try again</button></p>
  ) : null;
  // Making an account waits for the Terms first; that line comes before the bot check's.
  const consentNeeded = (step === "email" && mode === "create") || step === "new-account";
  const lockLine = consentNeeded && !terms ? <p className="sign-in-check text-xs text-muted">{TERMS_NEEDED}</p> : null;
  // In the form's flow, never over it. Until Cloudflare asks the person something it sits out of the flow with no size,
  // so the form keeps its spacing while the check runs unseen.
  const checkBox = botCheck ? <div ref={bot.box} className={bot.shown ? "contents" : "pointer-events-none absolute size-0 overflow-hidden"} /> : null;
  const codeField = (
    <div>
      <FieldLabel htmlFor="code">Code</FieldLabel>
      <input id="code" name="code" className="field cut-sm w-full font-mono" value={code} required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={busy} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
    </div>
  );
  const spamNote = <p className="text-xs text-muted">{SPAM_NOTE}</p>;
  // The resend button counts down to when the server takes another code, and stays locked until then.
  const resend = (purpose: "sign-in" | "reset", then: Step) => (
    <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy || wait > 0 || checking} onClick={() => void askCode(purpose, then)}>
      {wait > 0 ? `Send a new code in ${countdown(wait)}` : "Send a new code"}
    </button>
  );
  // Agreeing to the Terms (needed to make an account) and news and offers (off unless ticked). Both labelled; the links open
  // in a new tab, so the form keeps what was typed.
  const consent = (
    <div className="grid" data-sign-up-consent="">
      <label className="flex min-h-11 items-center gap-3" htmlFor={termsId}>
        <input id={termsId} name="terms" type="checkbox" className="h-5 w-5 flex-none accent-[var(--hot)]" checked={terms} disabled={busy} onChange={(e) => setTerms(e.target.checked)} />
        <span className="text-sm">I agree to the <a className="text-link" href={brand.legal.terms} target="_blank" rel="noopener noreferrer">Terms</a> and <a className="text-link" href={brand.legal.privacy} target="_blank" rel="noopener noreferrer">Privacy Policy</a></span>
      </label>
      {news ? (
        <label className="flex min-h-11 items-start gap-3 py-2" htmlFor={newsId}>
          <input id={newsId} name="news" type="checkbox" className="mt-px h-5 w-5 flex-none accent-[var(--hot)]" checked={wantsNews} disabled={busy} onChange={(e) => setWantsNews(e.target.checked)} />
          <span className="grid gap-1">
            <span className="text-sm">News and offers</span>
            <span className="text-xs text-muted">New tools and the odd offer.</span>
          </span>
        </label>
      ) : null}
    </div>
  );
  const codeSteps = step === "code" || step === "two-step" || step === "reset" || step === "restore" || step === "new-account";
  const submitLabel = busy ? "Working…"
    : step === "email" || step === "forgot" ? "Email me a code"
      : step === "reset" ? "Set password and sign in"
        : step === "restore" ? "Restore and sign in"
          : step === "new-account" || (step === "code" && mode === "create") ? "Create account"
            : "Sign in";
  const submitLocked = busy || ((step === "email" || step === "forgot") && checking) || (consentNeeded && !terms);

  const body = (
    <>
      <Wordmark width={112} height={38} />
      {inPlace ? <h2 id={inPlace.titleId} className="setup-question">{questionFor(step, mode)}</h2> : <h1 className="setup-question">{questionFor(step, mode)}</h1>}
      {step === "region" ? (
        <div className="setup-fields" data-region-refused="">
          <p className="text-sm text-muted">
            {freeAppUrl ? <>You can use <a className="underline underline-offset-2 hover:text-[color:var(--text)]" href={freeAppUrl}>the free app</a> instead.</> : "You can use the free app instead."}
          </p>
        </div>
      ) : step === "deleted" ? (
        <div className="setup-fields">
          <p className="text-sm text-muted">It can still be restored until {new Date(restoreUntil).toLocaleDateString()}.</p>
          {/* After Google the page has no address yet; the restore code goes to the account's email. */}
          {!email || google ? (
            <div>
              <FieldLabel htmlFor="restore-email">Email</FieldLabel>
              <input id="restore-email" name="email" type="email" className="field cut-sm w-full" value={email} required maxLength={254} autoComplete="email" disabled={busy} onChange={(e) => setEmail(e.target.value)} />
            </div>
          ) : null}
          {checkBox}
          {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
          <div className="setup-actions">
            <button type="button" className="btn-primary cut label min-h-11 text-sm" disabled={busy || !email || checking} onClick={() => void askCode("sign-in", "restore")}>Restore my account</button>
          </div>
          {checkLine}
          <div className="setup-actions">
            <button type="button" className="btn-quiet min-h-11 w-fit" onClick={restart}>Use another email</button>
          </div>
        </div>
      ) : (
        <form className="setup-fields" data-sign-in-mode={mode} onSubmit={(e) => void onSubmit(e)}>
          {step === "email" && mode === "create" ? consent : null}
          {step === "email" && google ? (
            <>
              <button type="button" className="btn-outline cut label min-h-11 text-sm flex w-full items-center justify-center gap-2.5" disabled={busy || (mode === "create" && !terms)} onClick={continueWithGoogle}>
                <GoogleMark />
                Continue with Google
              </button>
              <div className="flex items-center gap-3 text-xs text-muted" role="separator" aria-label="or">
                <span className="h-px flex-1 bg-[color:var(--hairline)]" />
                or
                <span className="h-px flex-1 bg-[color:var(--hairline)]" />
              </div>
            </>
          ) : null}
          {step === "email" || step === "password" || step === "forgot" ? (
            <div>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <input id="email" name="email" type="email" className="field cut-sm w-full" value={email} required maxLength={254} autoComplete="email" disabled={busy} onChange={(e) => setEmail(e.target.value)} />
            </div>
          ) : step === "new-account" ? (
            <p className="text-sm text-muted">There&apos;s no Riff account for {email} yet. Agree to the Terms to create one.</p>
          ) : step === "reset" ? (
            <div className="grid gap-1">
              <p className="text-sm text-muted">If {email} has a Riff account, a code is on its way. It works for 10 minutes.</p>
              {spamNote}
            </div>
          ) : (
            <div className="grid gap-1">
              <p className="text-sm text-muted">We sent a 6-digit code to {email}. It works for 10 minutes.</p>
              {spamNote}
            </div>
          )}
          {step === "new-account" ? consent : null}
          {codeSteps && step !== "new-account" ? codeField : null}
          {step === "password" ? (
            <div>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <input id="password" name="password" type="password" className="field cut-sm w-full" value={password} required maxLength={256} autoComplete="current-password" disabled={busy} onChange={(e) => setPassword(e.target.value)} />
            </div>
          ) : null}
          {step === "reset" ? (
            <div>
              <FieldLabel htmlFor="new-password">New password</FieldLabel>
              <input id="new-password" name="new-password" type="password" className="field cut-sm w-full" value={password} required minLength={10} maxLength={256} autoComplete="new-password" disabled={busy} onChange={(e) => setPassword(e.target.value)} />
            </div>
          ) : null}
          {checkBox}
          {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
          {/* The main action spans the field's width, right under it; any other way on sits centred beneath, quiet. */}
          <button type="submit" className="btn-primary cut label min-h-11 w-full text-sm" disabled={submitLocked}>{submitLabel}</button>
          {lockLine ?? (step === "email" || step === "forgot" ? checkLine : null)}
          <div className="sign-in-alt">
            {step === "email" && mode === "sign-in" ? <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={() => { setError(null); setStep("password"); }}>Use a password instead</button> : null}
            {step === "password" ? (
              <>
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={() => { setError(null); setStep("forgot"); }}>Forgot password?</button>
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={restart}>Email me a code instead</button>
              </>
            ) : null}
            {step === "forgot" ? <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={() => { setError(null); setStep("password"); }}>Back to sign in</button> : null}
            {step === "code" || step === "restore" ? (
              <>
                {resend("sign-in", step)}
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={restart}>Use another email</button>
              </>
            ) : null}
            {step === "reset" ? (
              <>
                {resend("reset", "reset")}
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={() => { setCode(""); setPassword(""); setError(null); setStep("forgot"); }}>Use another email</button>
              </>
            ) : null}
            {step === "new-account" ? <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={restart}>Use another email</button> : null}
            {step === "two-step" ? <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={restart}>Start again</button> : null}
          </div>
          {/* A resend that waits only for the bot check says so, like the first request. */}
          {(step === "code" || step === "reset" || step === "restore") && wait <= 0 ? checkLine : null}
          {step === "email" ? (
            <p className="flex min-h-11 flex-wrap items-center justify-center gap-x-1 text-sm text-muted">
              <span>{mode === "sign-in" ? "New to Riff?" : "Already have an account?"}</span>
              <button type="button" className="text-link" disabled={busy} onClick={() => switchMode(mode === "sign-in" ? "create" : "sign-in")}>
                {mode === "sign-in" ? "Create an account" : "Sign in"}
              </button>
            </p>
          ) : null}
        </form>
      )}
      {google ? (
        <form ref={googleStart} method="post" action="/api/account/google" hidden>
          <input type="hidden" name="next" value={next} />
          {mode === "create" && terms ? <input type="hidden" name="terms" value="1" /> : null}
          {mode === "create" && terms && news && wantsNews ? <input type="hidden" name="news" value="1" /> : null}
        </form>
      ) : null}
    </>
  );
  if (!inPlace) return <WelcomeFrame label={mode === "create" ? "Create an account" : "Sign in"}>{body}</WelcomeFrame>;
  return (
    <div className="welcome-card guest-sign-in">
      <button type="button" className="kit-icon guest-sign-in-close" aria-label="Close" title="Close" onClick={inPlace.onClose}><CloseIcon /></button>
      {body}
    </div>
  );
}
