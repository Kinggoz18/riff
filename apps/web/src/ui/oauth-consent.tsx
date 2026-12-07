"use client";

import { useState } from "react";
import type { McpScope, OAuthPending } from "@riff/core";
import { brand } from "@/brand";
import { sendJson } from "@/settings/api";
import { ErrorLine, FieldLabel } from "./fields";
import { WelcomeFrame } from "./welcome-frame";

/** What a new app may start in a day unless the person sets another limit, in credits. */
const DEFAULT_DAILY_CREDITS = 500;

type Checked = { ok: true; pending: OAuthPending } | { ok: false; redirect: string | null; message: string };

/**
 * The person's answer to an AI app that asks to use Riff: one question, one main action. Starting jobs is offered only
 * when the app asked for it, with a daily limit shown only while it is ticked.
 */
export function OAuthConsent({ checked }: { checked: Checked }) {
  const { logo } = brand;
  const asksSpend = checked.ok && checked.pending.scopes.includes("riff.spend");
  const [spend, setSpend] = useState(asksSpend);
  const [daily, setDaily] = useState(String(DEFAULT_DAILY_CREDITS));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; hint: string } | null>(null);

  async function answer(allow: boolean) {
    if (!checked.ok) return;
    setBusy(true);
    setError(null);
    const scopes: McpScope[] = spend ? ["riff.read", "riff.spend"] : ["riff.read"];
    const got = await sendJson<{ redirect: string | null; message?: string }>("/api/mcp/decide", "POST", { query: checked.pending.query, allow, scopes, dailyCapCredits: spend && daily.trim() ? Number(daily) : null });
    if (!got.ok) {
      setBusy(false);
      setError({ message: got.message, hint: got.hint });
      return;
    }
    if (got.data.redirect) {
      window.location.assign(got.data.redirect);
      return;
    }
    setBusy(false);
    setError({ message: got.data.message ?? "That did not work.", hint: "Go back to the app and connect again." });
  }

  if (!checked.ok) {
    return (
      <WelcomeFrame label="Allow an app">
        <img src={logo.src} srcSet={`${logo.src} 1x, ${logo.src2x} 2x`} alt={logo.alt} width={112} height={38} />
        <h1 className="setup-question">This link can&apos;t be used</h1>
        <div className="setup-fields">
          <p className="text-sm text-muted">{checked.message}</p>
        </div>
        <div className="setup-actions">
          {checked.redirect ? <a className="btn-primary cut label inline-flex min-h-11 items-center justify-center text-sm" href={checked.redirect}>Back to the app</a> : <a className="btn-outline cut label inline-flex min-h-11 items-center justify-center text-sm" href="/">Go to Riff</a>}
        </div>
      </WelcomeFrame>
    );
  }

  const { client } = checked.pending;
  return (
    <WelcomeFrame label="Allow an app">
      <img src={logo.src} srcSet={`${logo.src} 1x, ${logo.src2x} 2x`} alt={logo.alt} width={112} height={38} />
      <h1 className="setup-question">Let {client.name} use Riff?</h1>
      <div className="setup-fields" data-oauth-consent={client.clientId}>
        <p className="text-sm text-muted">It can see your library and prices. You&apos;ll go back to {client.redirectHost}.</p>
        {asksSpend ? (
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={spend} disabled={busy} onChange={(e) => setSpend(e.target.checked)} />
            <span className="text-sm">Let it start jobs with my credit</span>
          </label>
        ) : null}
        {asksSpend && spend ? (
          <div>
            <FieldLabel htmlFor="daily-limit">Daily limit</FieldLabel>
            <div className="flex items-center gap-3">
              <input id="daily-limit" type="number" inputMode="numeric" min={1} step={1} className="field cut-sm w-32 font-mono" value={daily} disabled={busy} onChange={(e) => setDaily(e.target.value.replace(/[^\d]/g, ""))} />
              <span className="text-sm text-muted">credits a day</span>
            </div>
          </div>
        ) : null}
        {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      </div>
      <div className="setup-actions">
        <button type="button" className="btn-outline cut label min-h-11 text-sm" disabled={busy} onClick={() => void answer(false)}>Cancel</button>
        <button type="button" className="btn-primary cut label min-h-11 text-sm" disabled={busy || (spend && !Number(daily))} onClick={() => void answer(true)}>{busy ? "One moment…" : "Allow"}</button>
      </div>
    </WelcomeFrame>
  );
}
