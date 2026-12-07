"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BotCheckWidget } from "@riff/core";
import { brand } from "@/brand";
import { sendJson, type Fail } from "@/settings/api";
import { useBotCheck } from "./bot-check";
import { ErrorLine, FieldLabel } from "./fields";
import { CloseIcon } from "./nav-icons";
import { WelcomeFrame } from "./welcome-frame";

/**
 * The sign-in card shown over a page a guest is looking around (`deployment.guests`), instead of the sign-in page. It keeps
 * what the person had made on the page: nothing kept in this browser is cleared, and signing in calls `onSignedIn` instead
 * of leaving. Continue with Google comes back to `next`.
 */
export type InPlaceSignIn = { next: string; onSignedIn: () => void; onClose: () => void; titleId: string };

type Step = "email" | "code" | "password" | "two-step" | "reset" | "deleted" | "restore" | "region";
type Reply = { ok: true } | { status: "signed-in" } | { status: "two-step"; ticket: string } | { status: "deleted"; restoreUntil: string };

const QUESTIONS: Record<Step, string> = {
  email: "Sign in to Riff",
  code: "Check your email",
  password: "Sign in with your password",
  "two-step": "Check your email",
  reset: "Set a new password",
  deleted: "This account is being deleted",
  restore: "Restore your account",
  region: "Riff Online isn't available in your country yet",
};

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

/** A new code may be asked for once a minute. */
const RESEND_AFTER_SEC = 60;

export function SignInForm({ google = false, botCheck = null, freeAppUrl = null, inPlace = null }: { google?: boolean; botCheck?: BotCheckWidget | null; /** Where the free app is, for someone in a country where this is not sold. */ freeAppUrl?: string | null; inPlace?: InPlaceSignIn | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  const bot = useBotCheck(botCheck);
  const googleStart = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState<Step>(() => (sp.get("deleted") ? "deleted" : sp.get("problem") === "google-region" ? "region" : "email"));
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [ticket, setTicket] = useState("");
  const [restoreUntil, setRestoreUntil] = useState(() => sp.get("deleted") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Fail | null>(() => GOOGLE_PROBLEMS[sp.get("problem") ?? ""] ?? null);
  const [wait, setWait] = useState(0);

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
  async function send(action: string, body: Record<string, string>, checked = false): Promise<Reply | null> {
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
        return null;
      }
      return res.data;
    } finally {
      setBusy(false);
    }
  }

  /** Continue with Google: a plain form post, so the browser goes on to Google. No bot check: Google runs its own. */
  function continueWithGoogle(): void {
    const form = googleStart.current;
    if (busy || !form) return;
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
    } else {
      setRestoreUntil(reply.restoreUntil);
      setStep("deleted");
    }
  }

  async function askCode(purpose: "sign-in" | "reset", then: Step): Promise<void> {
    const reply = await send("code", { email, purpose }, true);
    if (!reply) return;
    setCode("");
    setWait(RESEND_AFTER_SEC);
    setStep(then);
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (step === "email") await askCode("sign-in", "code");
    else if (step === "code") land(await send("sign-in", { email, code }));
    else if (step === "password") land(await send("password", { email, password }));
    else if (step === "two-step") land(await send("two-step", { ticket, code }));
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

  // A step that sends a code waits for the bot check to hand back a token (a remembered pass needs none), so it never
  // goes out only to be refused. Cloudflare can take a while to load.
  const checking = bot.status !== "ready";
  const checkLine = botCheck && bot.status !== "ready" ? (
    bot.status === "waiting"
      ? <p className="sign-in-check text-xs text-muted" role="status">Checking you&apos;re human…</p>
      : <p className="sign-in-check text-xs text-muted" role="status">The human check didn&apos;t finish. <button type="button" className="text-link" onClick={bot.retry}>Try again</button></p>
  ) : null;
  const { logo } = brand;
  // In the form's flow, never over it. Until Cloudflare asks the person something it sits out of the flow with no size,
  // so the form keeps its spacing while the check runs unseen.
  const checkBox = botCheck ? <div ref={bot.box} className={bot.shown ? "contents" : "pointer-events-none absolute size-0 overflow-hidden"} /> : null;
  const codeField = (
    <div>
      <FieldLabel htmlFor="code">Code</FieldLabel>
      <input id="code" name="code" className="field cut-sm w-full font-mono" value={code} required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={busy} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
    </div>
  );

  const body = (
    <>
      <img src={logo.src} srcSet={`${logo.src} 1x, ${logo.src2x} 2x`} alt={logo.alt} width={112} height={38} />
      {inPlace ? <h2 id={inPlace.titleId} className="setup-question">{QUESTIONS[step]}</h2> : <h1 className="setup-question">{QUESTIONS[step]}</h1>}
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
          <div className="setup-actions">
            <button type="button" className="btn-quiet min-h-11 w-fit" onClick={restart}>Use another email</button>
          </div>
        </div>
      ) : (
        <form className="setup-fields" onSubmit={(e) => void onSubmit(e)}>
          {step === "email" && google ? (
            <>
              <button type="button" className="btn-outline cut label min-h-11 text-sm flex w-full items-center justify-center gap-2.5" disabled={busy} onClick={continueWithGoogle}>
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
          {step === "email" || step === "password" ? (
            <div>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <input id="email" name="email" type="email" className="field cut-sm w-full" value={email} required maxLength={254} autoComplete="email" disabled={busy} onChange={(e) => setEmail(e.target.value)} />
            </div>
          ) : (
            <p className="text-sm text-muted">We sent a 6-digit code to {email}. It works for 10 minutes.</p>
          )}
          {step === "code" || step === "two-step" || step === "reset" || step === "restore" ? codeField : null}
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
          <button type="submit" className="btn-primary cut label min-h-11 w-full text-sm" disabled={busy || (step === "email" && checking)}>
            {busy ? "Working…" : step === "email" ? "Email me a code" : step === "reset" ? "Set password and sign in" : step === "restore" ? "Restore and sign in" : "Sign in"}
          </button>
          {step === "email" ? checkLine : null}
          <div className="sign-in-alt">
            {step === "email" ? <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={() => { setError(null); setStep("password"); }}>Use a password instead</button> : null}
            {step === "password" ? (
              <>
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy || !email || checking} onClick={() => void askCode("reset", "reset")}>Forgot password?</button>
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={restart}>Email me a code instead</button>
              </>
            ) : null}
            {step === "code" || step === "reset" || step === "restore" ? (
              <>
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy || wait > 0 || checking} onClick={() => void askCode(step === "reset" ? "reset" : "sign-in", step)}>
                  {wait > 0 ? `Send a new code in ${wait} s` : "Send a new code"}
                </button>
                <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={restart}>Use another email</button>
              </>
            ) : null}
            {step === "two-step" ? <button type="button" className="btn-quiet min-h-11 w-fit" disabled={busy} onClick={restart}>Start again</button> : null}
          </div>
          {/* Accepted once, when the account is made (Terms 1.2); making it starts from this step, by code or by Google. */}
          {step === "email" ? (
            <p className="text-xs text-muted">
              By continuing you agree to the <a className="text-link" href={brand.legal.terms} target="_blank" rel="noopener noreferrer">Terms</a> and <a className="text-link" href={brand.legal.privacy} target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
            </p>
          ) : null}
        </form>
      )}
      {google ? (
        <form ref={googleStart} method="post" action="/api/account/google" hidden>
          <input type="hidden" name="next" value={next} />
        </form>
      ) : null}
    </>
  );
  if (!inPlace) return <WelcomeFrame label="Sign in">{body}</WelcomeFrame>;
  return (
    <div className="welcome-card guest-sign-in">
      <button type="button" className="kit-icon guest-sign-in-close" aria-label="Close" title="Close" onClick={inPlace.onClose}><CloseIcon /></button>
      {body}
    </div>
  );
}
