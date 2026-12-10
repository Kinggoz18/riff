"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AccountSettings } from "@riff/core";
import { sendJson, type Fail } from "@/settings/api";
import { ConfirmDialog } from "./dialog";
import { ErrorLine, FieldLabel } from "./fields";
import { ForgetLearned } from "./forget-learned";
import { SPAM_NOTE } from "./sign-in-form";

/** The section a step's outcome is shown under. */
type Where = "account" | "in" | "delete";

/** How this person signs in, in one plain line. */
function waysIn(account: AccountSettings): string {
  const ways = [account.google ? "Google" : null, "an email code", account.password ? "your password" : null].filter((way): way is string => way !== null);
  return `You sign in with ${ways.length > 1 ? `${ways.slice(0, -1).join(", ")} or ${ways.at(-1)}` : ways[0]}${account.twoStep ? ", then a code" : ""}.`;
}

/**
 * Settings, Account, where people sign in: who is signed in and how, signing out, the ways in (password, a second step,
 * Google), and deleting the account. Everything but signing out waits behind a closed disclosure.
 */
export function SettingsAccount({ account }: { account: AccountSettings }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  /** The step being sent, so its own button says so; `leaving` holds "Signing out…" until the next page opens. */
  const [running, setRunning] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<Fail | null>(null);
  const [asking, setAsking] = useState<"everywhere" | "delete" | "two-step" | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordCode, setPasswordCode] = useState("");
  const [passwordCodeSent, setPasswordCodeSent] = useState(false);
  const [stepPassword, setStepPassword] = useState("");
  const [deleteCode, setDeleteCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  // One plain line after a change, under the section it belongs to.
  const [done, setDone] = useState<{ where: Where; text: string } | null>(null);
  // Which section a failed step belongs to, so its error shows there; a dialog shows its own.
  const [errorAt, setErrorAt] = useState<Where>("account");

  async function act(action: string, body: Record<string, unknown> = {}, where: Where = "account"): Promise<boolean> {
    setBusy(true); setRunning(action);
    setError(null);
    setErrorAt(where);
    setDone(null);
    try {
      const res = await sendJson(`/api/account/${action}`, "POST", body);
      if (!res.ok) setError({ message: res.message, hint: res.hint });
      return res.ok;
    } finally {
      setBusy(false); setRunning(null);
    }
  }

  /** Sets or changes the password: with the current one, or with the code emailed for adding one. */
  async function savePassword(): Promise<void> {
    const proof = account.password ? { currentPassword } : { code: passwordCode };
    if (!(await act("set-password", { ...proof, newPassword }, "in"))) return;
    setCurrentPassword("");
    setNewPassword("");
    setPasswordCode("");
    setPasswordCodeSent(false);
    setDone({ where: "in", text: `${account.password ? "Password changed" : "Password set"}. Other browsers and devices are signed out.` });
    router.refresh();
  }

  async function sendPasswordCode(): Promise<void> {
    if (await act("change-code", {}, "in")) setPasswordCodeSent(true);
  }

  async function saveTwoStep(): Promise<void> {
    if (!(await act("set-two-step", { on: !account.twoStep, currentPassword: stepPassword }, "in"))) return;
    setAsking(null);
    setStepPassword("");
    setDone({ where: "in", text: account.twoStep ? "Second step is off." : "Second step is on. We'll email you a code after your password." });
    router.refresh();
  }

  async function signOutEverywhere(): Promise<void> {
    if (!(await act("sign-out-everywhere"))) return;
    setAsking(null);
    setDone({ where: "account", text: "Every other browser and device is signed out." });
  }

  async function removeGoogle(): Promise<void> {
    if (!(await act("unlink-google", {}, "in"))) return;
    setDone({ where: "in", text: "Google is removed. Sign in with an email code or your password." });
    router.refresh();
  }

  async function signOut(): Promise<void> {
    if (await act("sign-out")) {
      setLeaving(true);
      router.replace("/sign-in");
      router.refresh();
    }
  }

  async function sendDeleteCode(): Promise<void> {
    if (await act("delete-code", {}, "delete")) {
      setCodeSent(true);
      setAsking("delete");
    }
  }

  return (
    <div className="settings-page" data-settings-view="account">
      <section className="settings-page-section" aria-labelledby="account-you">
        <h2 id="account-you" className="label text-xs text-muted">Account</h2>
        <p className="settings-page-name"><span>{account.email ?? "No email address"}</span></p>
        <p className="text-xs text-muted">{waysIn(account)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-outline cut label min-h-11 px-5 text-sm" disabled={busy || leaving} aria-busy={running === "sign-out" || leaving || undefined} onClick={() => void signOut()}>{running === "sign-out" || leaving ? "Signing out…" : "Sign out"}</button>
          <button type="button" className="btn-quiet min-h-11" disabled={busy || leaving} onClick={() => setAsking("everywhere")}>Sign out everywhere</button>
        </div>
        {done?.where === "account" ? <p className="text-sm" role="status">{done.text}</p> : null}
        {error && !asking && errorAt === "account" ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      </section>

      <section className="settings-page-section" aria-labelledby="account-in">
        <h2 id="account-in" className="label text-xs text-muted">Signing in</h2>
        <div className="settings-page-list">
        <details className="disclosure">
          <summary className="label text-xs text-muted">Password · {account.password ? "Set" : "Not set"}</summary>
          <div className="disclosure-body grid gap-3">
            <p className="settings-page-note text-xs text-muted">{account.password ? "Change it with your current password." : passwordCodeSent ? `We sent a 6-digit code to ${account.email}. ${SPAM_NOTE}` : "Add one to sign in without waiting for a code. We email you a code to confirm it's you."}</p>
            {account.password ? (
              <div>
                <FieldLabel htmlFor="account-current">Current password</FieldLabel>
                <input id="account-current" type="password" className="field cut-sm w-full" autoComplete="current-password" maxLength={256} value={currentPassword} disabled={busy} onChange={(e) => setCurrentPassword(e.target.value)} />
              </div>
            ) : null}
            <div>
              <FieldLabel htmlFor="account-new">New password</FieldLabel>
              <input id="account-new" type="password" className="field cut-sm w-full" autoComplete="new-password" minLength={10} maxLength={256} value={newPassword} disabled={busy} onChange={(e) => setNewPassword(e.target.value)} />
            </div>
            {!account.password && passwordCodeSent ? (
              <div>
                <FieldLabel htmlFor="account-password-code">Code</FieldLabel>
                <input id="account-password-code" className="field cut-sm w-full font-mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={passwordCode} disabled={busy} onChange={(e) => setPasswordCode(e.target.value.replace(/\D/g, ""))} />
              </div>
            ) : null}
            {account.password ? (
              <button type="button" className="btn-outline cut label min-h-11 w-fit px-5 text-sm" disabled={busy || newPassword.length < 10 || !currentPassword} aria-busy={running === "set-password" || undefined} onClick={() => void savePassword()}>{running === "set-password" ? "Saving…" : "Change password"}</button>
            ) : passwordCodeSent ? (
              <button type="button" className="btn-outline cut label min-h-11 w-fit px-5 text-sm" disabled={busy || newPassword.length < 10 || passwordCode.length !== 6} aria-busy={running === "set-password" || undefined} onClick={() => void savePassword()}>{running === "set-password" ? "Saving…" : "Set password"}</button>
            ) : (
              <button type="button" className="btn-outline cut label min-h-11 w-fit px-5 text-sm" disabled={busy || newPassword.length < 10} aria-busy={running === "change-code" || undefined} onClick={() => void sendPasswordCode()}>{running === "change-code" ? "Sending…" : "Email me a code"}</button>
            )}
            {newPassword.length > 0 && newPassword.length < 10 ? <p className="text-xs text-muted">Use at least 10 characters.</p> : null}
          </div>
        </details>
        <details className="disclosure">
          <summary className="label text-xs text-muted">Second step · {account.twoStep ? "On" : "Off"}</summary>
          <div className="disclosure-body grid gap-2">
            <label className="settings-switch">
              <input type="checkbox" checked={account.twoStep} disabled={busy || !account.password} onChange={() => { setError(null); setAsking("two-step"); }} />
              <span>Ask for an email code after your password</span>
            </label>
            {!account.password ? <p className="text-xs text-muted">Set a password first.</p> : null}
          </div>
        </details>
        {account.google ? (
          <details className="disclosure">
            <summary className="label text-xs text-muted">Google · Linked</summary>
            <div className="disclosure-body grid gap-2">
              <p className="settings-page-note text-xs text-muted">Continue with Google signs you in. An email code always works too.</p>
              <button type="button" className="btn-quiet settings-page-lone min-h-11 w-fit" disabled={busy} aria-busy={running === "unlink-google" || undefined} onClick={() => void removeGoogle()}>{running === "unlink-google" ? "Removing…" : "Remove Google"}</button>
            </div>
          </details>
        ) : null}
        </div>
        {done?.where === "in" ? <p className="text-sm" role="status">{done.text}</p> : null}
        {error && !asking && errorAt === "in" ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      </section>

      <section className="settings-page-section" aria-labelledby="account-help">
        <h2 id="account-help" className="label text-xs text-muted">Help</h2>
        <p className="settings-page-note text-xs text-muted">A question, a billing problem or something not working? We reply by email.</p>
        <Link className="btn-quiet settings-page-lone min-h-11 inline-flex w-fit items-center" href="/contact">Contact us</Link>
      </section>

      <ForgetLearned layout="account" />

      <section className="settings-page-section" aria-labelledby="account-delete">
        <h2 id="account-delete" className="label text-xs text-muted">Delete account</h2>
        <p className="settings-page-note text-xs text-muted">Your projects, files and credit go 7 days after you ask. Sign in with an email code before then to restore everything.</p>
        <button type="button" className="btn-quiet settings-page-lone min-h-11" disabled={busy || leaving} aria-busy={running === "delete-code" || undefined} onClick={() => void sendDeleteCode()}>{running === "delete-code" ? "Sending code…" : "Delete my account"}</button>
        {error && !asking && errorAt === "delete" ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      </section>

      {asking === "everywhere" ? (
        <ConfirmDialog title="Sign out everywhere?" action="Sign out everywhere" busy={busy} busyAction="Signing out…" onCancel={() => { setAsking(null); setError(null); }} onConfirm={() => void signOutEverywhere()}>
          <p>Every other browser and device is signed out. This one stays signed in.</p>
          {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
        </ConfirmDialog>
      ) : null}
      {asking === "two-step" ? (
        <ConfirmDialog title={account.twoStep ? "Turn off the second step?" : "Turn on the second step?"} action={account.twoStep ? "Turn off" : "Turn on"} busy={busy} busyAction={account.twoStep ? "Turning off…" : "Turning on…"} onCancel={() => { setAsking(null); setStepPassword(""); setError(null); }} onConfirm={() => { if (!stepPassword) { setError({ message: "Enter your password.", hint: "It confirms the change is yours." }); return; } void saveTwoStep(); }}>
          <p>{account.twoStep ? "You'll sign in with your password alone." : "After your password, we'll email you a code to finish signing in."}</p>
          <div>
            <FieldLabel htmlFor="account-step-password">Password</FieldLabel>
            <input id="account-step-password" type="password" className="field cut-sm w-full" autoComplete="current-password" maxLength={256} value={stepPassword} onChange={(e) => setStepPassword(e.target.value)} />
          </div>
          {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
        </ConfirmDialog>
      ) : null}
      {asking === "delete" && codeSent ? (
        <ConfirmDialog title="Delete your account?" action="Delete account" tone="danger" busy={busy || leaving} busyAction="Deleting…" onCancel={() => { setAsking(null); setDeleteCode(""); setError(null); }} onConfirm={() => { if (deleteCode.length !== 6) { setError({ message: "Enter the 6-digit code.", hint: "It's in the email we just sent." }); return; } void act("delete", { code: deleteCode }).then((ok) => { if (ok) { setLeaving(true); router.replace("/sign-in"); router.refresh(); } }); }}>
          <p>We sent a 6-digit code to {account.email}. Enter it to delete the account. You can restore it for 7 days.</p>
          <p className="text-xs text-muted">{SPAM_NOTE}</p>
          <div>
            <FieldLabel htmlFor="account-delete-code">Code</FieldLabel>
            <input id="account-delete-code" className="field cut-sm w-full font-mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={deleteCode} onChange={(e) => setDeleteCode(e.target.value.replace(/\D/g, ""))} />
          </div>
          {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
